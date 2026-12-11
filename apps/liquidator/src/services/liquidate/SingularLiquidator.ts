import type {
  CommonSchema,
  FullLiquidatorSchema,
  LiquidationStrategyKind,
  OptimisticResult,
  PartialLiquidatorSchema,
  StrategyOutcomes,
  StrategyPreviews,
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
  type Hex,
  type TransactionReceipt,
} from "viem";
import { DI } from "../../di.js";
import type { ExplainedError } from "../../errors/index.js";
import { TransactionRevertedError } from "../../errors/index.js";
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
  LiquidatorContractsHealth,
  MakeLiquidatableResult,
} from "./types.js";

type OptimisticStrategyResult = {
  preview?: StrategyPreviews<bigint>[LiquidationStrategyKind];
  outcome?: StrategyOutcomes<bigint>[LiquidationStrategyKind];
  receipt?: TransactionReceipt;
} & (
  | {
      success: true;
      state: CreditAccountData;
      balancesAfter: LiquidatorBalances;
    }
  | { success: false; error: Error; decoded?: ExplainedError }
);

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
    const total = accounts.length;
    const debugS = this.config.debugAccount ? "selective " : "";
    this.logger.info(`${debugS}optimistic liquidation for ${total} accounts`);

    for (let i = 0; i < total; i++) {
      const acc = accounts[i];
      LoggerFactory.setLogContext({ account: acc.creditAccount });
      const result = await this.#liquidateOneOptimistic(acc);
      LoggerFactory.clearLogContext();
      const status = result.isError ? "FAIL" : "OK";
      const msg = `[${i + 1}/${total}] ${acc.creditAccount} in ${acc.creditManager} ${status}`;
      if (result.isError) {
        this.logger.warn(msg);
      } else {
        this.logger.info(msg);
      }
    }
    const success = this.optimistic.get().filter(r => !r.isError).length;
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

        await s.prepare?.(ca, preview);
        const request = await s.simulate(ca, preview);
        const receipt = await this.client.sendTx(request);
        if (receipt.status === "success") {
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
        } else {
          throw new TransactionRevertedError(receipt);
        }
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
    let strategyResult: OptimisticStrategyResult | undefined;
    let strategy: ILiquidationStrategy | undefined;
    let makeLiquidatable: MakeLiquidatableResult | undefined;

    // At most one strategy may apply to a given account
    // A violation indicates a misconfigured optimistic run
    const applicable = this.#strategies.filter(s => s.isApplicable(acc, true));
    if (applicable.length > 1) {
      throw new Error(
        `${applicable.length} strategies apply to ${acc.creditAccount} in optimistic mode: ${applicable.map(s => s.name).join(", ")}`,
      );
    }

    try {
      strategy = applicable.length === 1 ? applicable[0] : undefined;
      const receiver = strategy?.premiumReceiver ?? this.client.address;
      const balanceBefore = await this.#getBalances(acc.underlying, receiver);

      if (strategy) {
        makeLiquidatable = await strategy.makeLiquidatable(acc);
        strategyResult = await this.#liquidateOneOptimisticStrategy(
          makeLiquidatable.account,
          strategy,
          makeLiquidatable.snapshotId,
        );
      }

      if (strategyResult) {
        if (strategy) {
          // strategy/setup/preview/outcome correlate in the discriminated union; assign together
          Object.assign(result, {
            strategy: strategy.kind,
            trackId: strategy.kind,
            setup: makeLiquidatable!.setup,
            preview: strategyResult.preview,
            outcome: strategyResult.outcome,
          });
        }
        result.calls = strategyResult.preview?.calls as MultiCall[];
        result.callsHuman = this.sdk.stringifyMultiCall([
          ...(strategyResult.preview?.calls ?? []),
        ]);

        if (strategyResult.success) {
          result.balancesAfter = filterDustUSD({
            account: strategyResult.state,
            sdk: this.sdk,
          });
          result.hfAfter = strategyResult.state.healthFactor;
          result.liquidatorPremium =
            strategyResult.balancesAfter.underlying - balanceBefore.underlying;
          result.gasCost = balanceBefore.eth - strategyResult.balancesAfter.eth;
        }
        result.gasUsed = strategyResult.receipt?.gasUsed ?? 0n;
        result.isError = !strategyResult.success;

        if (strategyResult?.success === false) {
          // Reuse the trace decoded inside `#liquidateOneOptimisticStrategy`
          // (saved before snapshot rollback). Fall back to explaining here
          // only if that pre-decoding failed for some reason.
          const decoded =
            strategyResult.decoded ??
            (await this.errorHandler.explain(strategyResult.error, {
              saveTrace: true,
              creditAccount: acc.creditAccount,
            }));
          result.traceFile = decoded.traceFile;
          result.error = `cannot liquidate: ${decoded.longMessage}`.replaceAll(
            "\n",
            "\\n",
          );
          this.logger.error(`cannot liquidate: ${decoded.shortMessage}`);
        } else {
          this.#logBalancesChange(result.balancesBefore, result.balancesAfter);
        }
      } else {
        result.isError = true;
        result.error = "no applicable strategy found";
        this.logger.error("no applicable strategy found");
      }
    } catch (e) {
      result.isError = true;
      const decoded = await this.errorHandler.explain(e, {
        saveTrace: true,
        creditAccount: acc.creditAccount,
      });
      result.traceFile = decoded.traceFile;
      result.error = decoded.longMessage.replaceAll("\n", "\\n");
      this.logger.error(`cannot liquidate: ${decoded.shortMessage}`);
    }

    result.duration = Date.now() - start;
    this.optimistic.push(result);

    return result;
  }

  async #liquidateOneOptimisticStrategy(
    acc: CreditAccountData,
    strategy: ILiquidationStrategy,
    snapshotId_: Hex | undefined,
  ): Promise<OptimisticStrategyResult> {
    let snapshotId = snapshotId_;
    const logger = this.logger.child({ strategy: strategy.name });
    let result: OptimisticStrategyResult = {
      success: true,
      state: acc,
      balancesAfter: { eth: 0n, underlying: 0n },
    };
    try {
      logger.debug({ snapshotId, strategy: strategy.name }, "previewing...");
      result.preview = await strategy.preview(acc);
      logger.debug("preview successful");

      // writes here (e.g. approvals) must happen before the snapshot below,
      // so that they are not rolled back and can be reused by the next account
      await strategy.prepare?.(acc, result.preview);

      const request = await strategy.simulate(acc, result.preview);
      logger.debug("simulate successful");

      // snapshotId might be present if we had to setup liquidation conditions for single account
      // otherwise, not write requests has been made up to this point, and it's safe to take snapshot now
      if (!snapshotId) {
        snapshotId = await this.client.anvil.snapshot();
      }
      // ------ Actual liquidation (write request start here) -----
      result.receipt = await this.client.sendTx(request);
      logger.debug(
        `Liquidation tx receipt: hash=${result.receipt.transactionHash}, status=${result.receipt.status}, gas=${result.receipt.cumulativeGasUsed.toString()}`,
      );
      if (result.receipt.status !== "success") {
        throw new TransactionRevertedError(result.receipt);
      }
      const ca = await this.sdk.accounts.getCreditAccountData(
        acc.creditAccount,
      );
      if (!ca) {
        throw new Error(
          `account ${acc.creditAccount} not found after liquidation`,
        );
      }
      result.state = ca;
      result.balancesAfter = await this.#getBalances(
        acc.underlying,
        strategy.premiumReceiver,
      );
      result.outcome = await strategy.collectOutcome?.(
        acc,
        result.preview,
        result.receipt,
      );
    } catch (e) {
      logger.error(e, "strategy failed");
      // Decode the error (and save foundry trace) before reverting the snapshot
      const decoded = await this.errorHandler.explain(e, {
        saveTrace: true,
        creditAccount: acc.creditAccount,
      });
      result = { ...result, success: false, error: e as Error, decoded };
    } finally {
      if (snapshotId) {
        await this.client.anvil.revert({ id: snapshotId });
      }
    }
    return result;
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
