import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type {
  CommonSchema,
  FullLiquidatorSchema,
  OptimisticResult,
  PartialLiquidatorSchema,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressMap,
  AddressSet,
  type CreditAccountData,
  chains,
  filterDustUSD,
  formatBN,
  type MultiCall,
  NATIVE_ADDRESS,
} from "@gearbox-protocol/sdk/onchain";
import {
  type Address,
  erc20Abi,
  formatEther,
  type TransactionReceipt,
} from "viem";
import { DI } from "../../di.js";
import {
  ExecuteLiquidationError,
  type ExplainedError,
  getOptimisticError,
  getTransactionHash,
  ReadBalancesError,
} from "../../errors/index.js";
import { LoggerFactory } from "../../log/index.js";
import type { CreditAccountWhitelist } from "../CreditAccountWhitelist.js";
import {
  LiquidationErrorNotification,
  LiquidationStartNotification,
  LiquidationSuccessNotification,
} from "../notifier/index.js";
import AbstractLiquidator, {
  type LiquidatorBalances,
} from "./AbstractLiquidator.js";
import { AccountSnapshot } from "./AccountSnapshot.js";
import LiquidationStrategyDeleverage from "./LiquidationStrategyDeleverage.js";
import LiquidationStrategyFull from "./LiquidationStrategyFull.js";
import LiquidationStrategyLossPolicy from "./LiquidationStrategyLossPolicy.js";
import LiquidationStrategyPartial from "./LiquidationStrategyPartial.js";
import LiquidationStrategyRWAViaStablecoins from "./LiquidationStrategyRWAViaStablecoins.js";
import LiquidationStrategyWalletFull from "./LiquidationStrategyWalletFull.js";
import LiquidationStrategyWalletPartial from "./LiquidationStrategyWalletPartial.js";
import type {
  ILiquidationStrategy,
  ILiquidatorService,
  LiquidationRequest,
  LiquidatorContractsHealth,
} from "./types.js";

export default class SingularLiquidator
  extends AbstractLiquidator<CommonSchema>
  implements ILiquidatorService
{
  @DI.Inject(DI.Whitelist)
  whitelist!: CreditAccountWhitelist;

  #strategies: ILiquidationStrategy[] = [];

  constructor() {
    super();
    const add = (s: any) => {
      this.#strategies.push(s);
    };
    const liquidationMode = this.config.liquidationMode ?? "full";
    switch (liquidationMode) {
      case "full": {
        const cfg = this.config as unknown as FullLiquidatorSchema;
        switch (cfg.strategy) {
          case "auto":
            add(new LiquidationStrategyLossPolicy());
            add(new LiquidationStrategyFull("full fallback"));
            add(new LiquidationStrategyRWAViaStablecoins());
            break;
          case "rwa":
            add(new LiquidationStrategyRWAViaStablecoins());
            break;
          case "loss":
            add(new LiquidationStrategyLossPolicy());
            break;
          case "full":
            add(new LiquidationStrategyFull());
            break;
        }
        return;
      }
      case "deleverage":
        add(new LiquidationStrategyDeleverage());
        return;
      case "wallet-full":
        add(new LiquidationStrategyWalletFull());
        return;
      case "wallet-partial":
        add(new LiquidationStrategyWalletPartial());
        return;
      case "partial": {
        const cfg = this.config as unknown as PartialLiquidatorSchema;
        add(new LiquidationStrategyPartial());
        if (cfg.partialFallback) {
          add(new LiquidationStrategyFull("full fallback"));
        }
        return;
      }
    }
  }

  override async launch(): Promise<void> {
    await super.launch();
    if (this.config.optimistic && this.#strategies.length !== 1) {
      throw new Error(
        `optimistic mode requires exactly one strategy, got ${this.#strategies.length}`,
      );
    }
    this.logger.info(
      `launching strategies: ${this.#strategies.map(s => s.name).join(", ")}`,
    );
    const balanceBefore = await this.client.pub.getBalance({
      address: this.client.address,
    });
    // launch consecutively since there might be write transactions (contract deployments)
    for (const s of this.#strategies) {
      await s.launch();
    }
    await this.#logGasSpent(balanceBefore);
  }

  public override get contractsHealth(): LiquidatorContractsHealth {
    return Object.assign({}, ...this.#strategies.map(s => s.contractsHealth));
  }

  /**
   * Logs how much of the gas token the strategies spent during launch, on contract deploys and their configuration
   */
  async #logGasSpent(balanceBefore: bigint): Promise<void> {
    const balanceAfter = await this.client.pub.getBalance({
      address: this.client.address,
    });
    const spent =
      balanceBefore > balanceAfter ? balanceBefore - balanceAfter : 0n;
    const spentUsd =
      this.sdk.marketRegister.markets[0]?.priceOracle.safeConvertToUSD(
        NATIVE_ADDRESS,
        spent,
      ).value ?? 0n;
    const { symbol } = chains[this.config.network].nativeCurrency;
    this.logger.info(
      { tag: "deploy" },
      `spent ${formatEther(spent)} ${symbol} (${formatBN(spentUsd, 8)} USD) on liquidator contracts, balance after: ${formatEther(balanceAfter)} ${symbol}`,
    );
  }

  public async syncState(_blockNumber: bigint): Promise<void> {
    // sync consecutively since there might be write transactions (contract deployments)
    for (const s of this.#strategies) {
      await s.syncState(_blockNumber);
    }
  }

  public async liquidate(accounts: CreditAccountData[]): Promise<void> {
    if (!accounts.length) {
      return;
    }
    this.logger.warn(`Need to liquidate ${accounts.length} accounts`);
    for (const ca of accounts) {
      LoggerFactory.setLogContext({ account: ca.creditAccount });
      await this.#liquidateOne(ca);
      LoggerFactory.clearLogContext();
    }
  }

  public async liquidateOptimistic(
    accounts: CreditAccountData[],
  ): Promise<void> {
    const [strategy] = this.#strategies;
    const queued: CreditAccountData[] = [];
    const notApplicable: Address[] = [];
    for (const acc of accounts) {
      if (strategy.isApplicable(acc, true)) {
        queued.push(acc);
      } else {
        notApplicable.push(acc.creditAccount);
      }
    }
    await this.outputWriter.append({
      type: "start",
      startBlock: this.config.startBlock,
      queued: queued.map(acc => acc.creditAccount),
      notApplicable,
    });

    const total = queued.length;
    const debugS = this.config.debugAccount ? "selective " : "";
    this.logger.info(
      `${debugS}optimistic liquidation for ${total} accounts, no applicable strategy for ${notApplicable.length} accounts`,
    );

    let success = 0;
    for (const [i, acc] of queued.entries()) {
      LoggerFactory.setLogContext({ account: acc.creditAccount });
      const result = await this.#liquidateOneOptimistic(acc);
      LoggerFactory.clearLogContext();
      const status = result.error ? "FAIL" : "OK";
      const msg = `[${i + 1}/${total}] ${acc.creditAccount} in ${acc.creditManager} ${status}`;
      if (result.error) {
        this.logger.warn(msg);
      } else {
        success++;
        this.logger.info(msg);
      }
    }
    this.logger.info(
      `optimistic liquidation finished: ${success}/${total} accounts liquidated`,
    );
  }

  async #liquidateOne(ca: CreditAccountData): Promise<void> {
    const cm = this.sdk.marketRegister.findCreditManager(ca.creditManager);
    this.logger.debug(
      {
        borrower: ca.owner,
        manager: cm.name,
        hf: ca.healthFactor,
        isExpired: cm.isExpired,
      },
      "liquidating account",
    );
    if (this.skipList.has(ca.creditAccount)) {
      this.logger.warn("skipping this account");
      return;
    }
    let pathHuman: string[] | undefined;
    let skipOnFailure = false;
    const whitelistReason = this.whitelist.match(ca, "soft")?.reason;

    this.notifier.notify(new LiquidationStartNotification(this.sdk, ca));

    for (const s of this.#strategies) {
      if (!s.isApplicable(ca, false)) {
        this.logger.debug(`strategy ${s.name} is not applicable`);
        continue;
      }
      try {
        const preview = await s.preview(ca);
        skipOnFailure ||= !!preview.skipOnFailure;
        pathHuman = this.sdk.stringifyMultiCall([...preview.calls]);
        this.logger.debug({ pathHuman }, "path found");

        await s.prepare(ca, preview);
        const request = await s.simulate(ca, preview);
        const receipt = await this.#execute(request);
        this.notifier.alert(
          new LiquidationSuccessNotification(
            this.sdk,
            ca,
            receipt,
            s.name,
            pathHuman,
          ),
        );
        return;
      } catch (e) {
        const decoded = await this.errorHandler.explain(e);
        this.logger.error(
          `cant liquidate with ${s.name}: ${decoded.shortMessage}`,
        );
        this.notifier.alert(
          new LiquidationErrorNotification(
            this.sdk,
            ca,
            s.name,
            decoded.shortMessage,
            pathHuman,
            whitelistReason,
            getTransactionHash(e),
          ),
        );
      }
    }

    if (skipOnFailure) {
      this.skipList.add(ca.creditAccount);
      this.logger.warn("adding to skip list");
    }
  }

  async #liquidateOneOptimistic(
    acc: CreditAccountData,
  ): Promise<OptimisticResult<bigint>> {
    const [strategy] = this.#strategies;
    const cm = this.sdk.marketRegister.findCreditManager(acc.creditManager);
    this.logger.debug(
      {
        borrower: acc.owner,
        manager: cm.name,
        hf: acc.healthFactor,
        isExpired: cm.isExpired,
      },
      "liquidating account",
    );
    const result = this.newOptimisticResult(acc);
    const start = Date.now();
    const snapshot = new AccountSnapshot(this.client.anvil);
    let restoreError: unknown;

    try {
      let balanceBefore: LiquidatorBalances;
      try {
        balanceBefore = await this.#getBalances(
          acc.underlying,
          strategy.premiumReceiver,
        );
      } catch (e) {
        throw new ReadBalancesError(e);
      }
      const { account: ca, setup } = await strategy.makeLiquidatable(
        acc,
        snapshot,
      );
      // strategy/setup/preview/outcome correlate in the discriminated union, which a field assignment cannot express
      Object.assign(result, {
        strategy: strategy.kind,
        trackId: strategy.kind,
        setup,
      });

      this.logger.debug("previewing...");
      const preview = await strategy.preview(ca);
      this.logger.debug("preview successful");
      Object.assign(result, { preview });
      result.calls = preview.calls as MultiCall[];
      result.callsHuman = this.sdk.stringifyMultiCall([...preview.calls]);

      // writes here (e.g. approvals) must happen before the snapshot below,
      // so that they are not rolled back and can be reused by the next account
      await strategy.prepare(ca, preview);

      const request = await strategy.simulate(ca, preview);
      this.logger.debug("simulate successful");

      // no-op when the setup has already taken the snapshot
      await snapshot.take();

      const receipt = await this.#execute(request);
      result.gasUsed = receipt.gasUsed;
      this.logger.debug(
        `Liquidation tx receipt: hash=${receipt.transactionHash}, status=${receipt.status}, gas=${receipt.cumulativeGasUsed.toString()}`,
      );
      const caAfter = await this.sdk.accounts.getCreditAccountData(
        acc.creditAccount,
      );
      if (!caAfter) {
        throw new Error(
          `account ${acc.creditAccount} not found after liquidation`,
        );
      }
      const balancesAfter = await this.#getBalances(
        acc.underlying,
        strategy.premiumReceiver,
      );
      const outcome = await strategy.collectOutcome?.(ca, preview, receipt);
      Object.assign(result, { outcome });
      result.balancesAfter = filterDustUSD({ account: caAfter, sdk: this.sdk });
      result.hfAfter = caAfter.healthFactor;
      result.liquidatorPremium =
        balancesAfter.underlying - balanceBefore.underlying;
      result.gasCost = balanceBefore.eth - balancesAfter.eth;
      this.#logBalancesChange(result.balancesBefore, result.balancesAfter);
    } catch (e) {
      // the trace must be captured before the fork is restored
      const decoded = await this.#explainOptimistic(e, acc.creditAccount);
      result.traceFile = decoded.traceFile;
      result.error = decoded.error;
      this.logger.error(e, `cannot liquidate: ${decoded.shortMessage}`);
    } finally {
      try {
        await snapshot.restore();
      } catch (e) {
        restoreError = e;
      }
    }

    result.duration = Date.now() - start;
    await this.outputWriter.append({ type: "result", result });

    if (restoreError) {
      // the next account would run on a fork this one has changed
      throw restoreError;
    }
    return result;
  }

  /**
   * Explains a failed optimistic liquidation against the fork it failed on.
   * Trace capture is best effort: without it, the error is still classified
   */
  async #explainOptimistic(
    error: unknown,
    creditAccount: Address,
  ): Promise<ExplainedError> {
    try {
      return await this.errorHandler.explain(error, {
        saveTrace: true,
        creditAccount,
      });
    } catch (e) {
      this.logger.warn(e, "failed to explain liquidation error");
      const message = LiquidatorError.describe(error);
      return {
        shortMessage: message,
        longMessage: message,
        error: getOptimisticError(error),
      };
    }
  }

  /**
   * Sends the liquidation transaction
   * @throws {ExecuteLiquidationError}
   */
  async #execute(request: LiquidationRequest): Promise<TransactionReceipt> {
    try {
      return await this.client.sendTx(request);
    } catch (e) {
      throw new ExecuteLiquidationError(e);
    }
  }

  async #getBalances(
    underlyingToken: Address,
    receiver: Address,
  ): Promise<LiquidatorBalances> {
    const eth = await this.client.pub.getBalance({
      address: this.client.address,
    });
    const underlying = await this.client.pub.readContract({
      address: underlyingToken,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [receiver],
    });
    return { eth, underlying };
  }

  #logBalancesChange(
    prev_: Record<string, bigint>,
    next_: Record<string, bigint>,
  ): void {
    const prev = AddressMap.fromRecord(prev_);
    const next = AddressMap.fromRecord(next_);
    const tokens = new AddressSet([...prev.keys(), ...next.keys()]);
    const changes: Record<string, string>[] = [];
    for (const t of tokens) {
      const [prevB, nextB] = [prev.get(t), next.get(t)];
      const before = this.sdk.tokensMeta.formatBN(t, prevB);
      const after = this.sdk.tokensMeta.formatBN(t, nextB);
      const symbol = this.sdk.tokensMeta.symbol(t);
      changes.push({ symbol, before, after });
    }
    this.logger.debug(changes, "balances change");
  }
}
