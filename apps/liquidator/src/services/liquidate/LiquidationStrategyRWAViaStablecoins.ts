import { securitizeLiquidatorHelperAbi } from "@gearbox-protocol/liquidator-contracts/abi";
import type {
  FullLiquidatorSchema,
  LiqduiatorConfig,
  RwaStrategyPreview,
} from "@gearbox-protocol/liquidator-v2-config";
import { iCreditFacadeMulticallV310Abi } from "@gearbox-protocol/sdk/abi/310/generated";
import { setLTZero } from "@gearbox-protocol/sdk/dev";
import {
  type CreditAccountData,
  formatBN,
  hexEq,
  iSecuritizeRedemptionGatewayV311Abi,
  type OnchainSDK,
  PERCENTAGE_FACTOR,
  type SecuritizeRedemptionGatewayAdapterContract,
  sendRawTx,
} from "@gearbox-protocol/sdk/onchain";
import { type Address, BaseError, encodeFunctionData, parseEther } from "viem";
import { DI } from "../../di.js";
import {
  type ErrorHandler,
  errorAbis,
  LiquidationSkippedError,
  PreDecodedError,
  TransactionRevertedError,
} from "../../errors/index.js";
import { type ILogger, Logger } from "../../log/index.js";
import type Client from "../Client.js";
import AccountHelper from "./AccountHelper.js";
import {
  resolveRWAContext,
  SecuritizeLiquidatorHelperContract,
} from "./rwa/index.js";
import type {
  ILiquidationStrategy,
  LiquidationRequest,
  LiquidatorContractsHealth,
  MakeLiquidatableResult,
} from "./types.js";

export default class LiquidationStrategyRWAViaStablecoins
  extends AccountHelper
  implements ILiquidationStrategy<"rwa-via-stablecoins">
{
  @DI.Inject(DI.SDK)
  sdk!: OnchainSDK;

  @DI.Inject(DI.Config)
  config!: LiqduiatorConfig<FullLiquidatorSchema>;

  @DI.Inject(DI.Client)
  client!: Client;

  @DI.Inject(DI.ErrorHandler)
  errorHandler!: ErrorHandler;

  @Logger("RWAStrategy")
  logger!: ILogger;

  public readonly kind = "rwa-via-stablecoins" as const;

  #helper = new SecuritizeLiquidatorHelperContract();

  public get name(): string {
    return "rwa-via-stablecoins";
  }

  public get premiumReceiver(): Address {
    return this.client.address;
  }

  public get contractsHealth(): LiquidatorContractsHealth {
    return { securitizeHelper: this.#helper.deployStatus };
  }

  public async launch(): Promise<void> {
    if (this.sdk.rwa.factories.length === 0) {
      return;
    }
    await this.#helper.ensureDeployed();
  }

  public async syncState(_blockNumber: bigint): Promise<void> {}

  public isApplicable(ca: CreditAccountData, _optimistic: boolean): boolean {
    if (!this.#helper.isDeployed) {
      return false;
    }
    const ctx = resolveRWAContext(this.sdk, ca, this.logger);
    return !!ctx;
  }

  public async makeLiquidatable(
    ca: CreditAccountData,
  ): Promise<MakeLiquidatableResult<"rwa-via-stablecoins">> {
    if (!this.config.optimistic) {
      throw new Error("makeLiquidatable only works in optimistic mode");
    }
    const cs = this.sdk.marketRegister.findCreditManager(ca.creditManager);
    const ctx = resolveRWAContext(this.sdk, ca, this.logger);
    if (!ctx) {
      throw new Error(`Credit manager ${cs.name} is not an RWA credit manager`);
    }
    const { factory, dsToken, gateway } = ctx;
    this.logger.debug(
      {
        ca,
        factory: this.sdk.labelAddress(factory.address),
        dsToken: this.sdk.labelAddress(dsToken),
        gateway: this.sdk.labelAddress(gateway),
      },
      "making account liquidatable via stablecoins",
    );

    // RWA underlying is an ERC-4626 vault around the stablecoin we need to fund the redeemer with
    const meta = this.sdk.tokensMeta.mustGet(cs.underlying);
    if (!this.sdk.tokensMeta.isRWAUnderlying(meta)) {
      throw new Error(`underlying ${cs.underlying} is not an RWA underlying`);
    }
    const stable = meta.asset;

    const dsTok = ca.tokens.find(t => hexEq(t.token, dsToken));
    const dsBalance = dsTok?.balance ?? 0n;
    const dsQuota = dsTok?.quota ?? 0n;
    if (dsBalance === 0n) {
      throw new LiquidationSkippedError(
        "no-rwa-balance",
        "no DSToken balance on account",
      );
    }

    const adapterContract = cs.creditManager.adapters.mustGet(
      gateway,
    ) as SecuritizeRedemptionGatewayAdapterContract;
    const gatewayAdapter = adapterContract.address;
    const phantomToken = adapterContract.redemptionPhantomToken;
    const investor = await factory.getInvestor(ca.creditAccount);
    const totalDebt = ca.debt + ca.accruedInterest + ca.accruedFees;
    this.logger.debug(
      {
        stable: this.sdk.labelAddress(stable),
        gatewayAdapter,
        phantomToken: this.sdk.labelAddress(phantomToken),
        investor,
        twvUSD: `${formatBN(ca.twvUSD, 8)} USD`,
        totalValue: this.sdk.tokensMeta.formatBN(cs.underlying, ca.totalValue, {
          symbol: true,
        }),
        totalValueUSD: `${formatBN(ca.totalValueUSD, 8)} USD`,
        dsBalance: this.sdk.tokensMeta.formatBN(dsToken, dsBalance, {
          symbol: true,
        }),
        dsQuota: this.sdk.tokensMeta.formatBN(cs.underlying, dsQuota, {
          symbol: true,
        }),
        totalDebt: this.sdk.tokensMeta.formatBN(ca.underlying, totalDebt, {
          symbol: true,
        }),
      },
      "investor for account",
    );

    const snapshotId = await this.client.anvil.snapshot();
    try {
      // 1. Redeem all DSTokens via the factory multicall, impersonating the investor.
      //    Reduce DSToken quota to 0 and increase phantom token quota
      const redeemTx = factory.multicall(
        ca.creditAccount,
        [
          {
            target: cs.creditFacade.address,
            callData: encodeFunctionData({
              abi: iCreditFacadeMulticallV310Abi,
              functionName: "updateQuota",
              args: [phantomToken, (10n * dsQuota) / 9n, 0n],
            }),
          },
          {
            target: gatewayAdapter,
            callData: encodeFunctionData({
              abi: iSecuritizeRedemptionGatewayV311Abi,
              functionName: "redeem",
              args: [dsBalance, "0x"],
            }),
          },
          {
            target: cs.creditFacade.address,
            callData: encodeFunctionData({
              abi: iCreditFacadeMulticallV310Abi,
              functionName: "updateQuota",
              args: [dsToken, -dsQuota, 0n],
            }),
          },
        ],
        {
          protocol: "securitize",
          tokensToRegister: [],
          signaturesToCache: [],
        },
      );
      await this.client.anvil.impersonateAccount({ address: investor });
      await this.client.anvil.setBalance({
        address: investor,
        value: parseEther("100000"),
      });
      const hash = await sendRawTx(this.client.anvil, {
        account: investor,
        tx: redeemTx,
        gas: 30_000_000n,
      });

      const receipt = await this.client.anvil.waitForTransactionReceipt({
        hash,
      });
      await this.client.anvil.stopImpersonatingAccount({ address: investor });
      if (receipt.status === "reverted") {
        throw new TransactionRevertedError(receipt);
      }
      this.logger.debug(
        `redeemed ${this.sdk.tokensMeta.formatBN(dsToken, dsBalance, { symbol: true })} via ${this.sdk.labelAddress(gateway)} in tx ${hash}`,
      );

      // 2. Pick the redeemer that was just created (last unclaimed).
      const redeemers = await this.client.pub.readContract({
        abi: iSecuritizeRedemptionGatewayV311Abi,
        address: gateway,
        functionName: "getUnclaimedRedeemers",
        args: [ca.creditAccount],
      });
      if (redeemers.length === 0) {
        throw new Error(`no redeemers found for account ${ca.creditAccount}`);
      }
      const redeemer = redeemers[redeemers.length - 1];

      // 3. Fund the redeemer with enough stablecoin to cover the discounted debt.
      const amount =
        2n *
        ((totalDebt * PERCENTAGE_FACTOR) /
          BigInt(cs.creditManager.liquidationDiscount));
      await this.client.anvil.deal({
        erc20: stable,
        account: redeemer,
        amount,
      });
      this.logger.debug(
        `funded redeemer ${redeemer} with ${this.sdk.tokensMeta.formatBN(stable, amount, { symbol: true })}`,
      );

      // 4. Lower LTs to enable liquidation
      await setLTZero(this.client.anvil, cs.state, this.logger);

      const account = await this.sdk.accounts.getCreditAccountData(
        ca.creditAccount,
      );
      if (!account) {
        throw new Error(`account ${ca.creditAccount} not found after redeem`);
      }
      return {
        account,
        snapshotId,
        setup: { redemptionGateway: gateway, investor },
      };
    } catch (e) {
      // Save the foundry trace BEFORE reverting the snapshot
      const decoded = await this.errorHandler.explain(e, {
        saveTrace: true,
        creditAccount: ca.creditAccount,
        step: "make-liquidatable",
      });
      await this.client.anvil.revert({ id: snapshotId });
      this.logger.error(e, "error in makeLiquidatable");

      throw new PreDecodedError(e as Error, decoded);
    }
  }

  public async preview(ca: CreditAccountData): Promise<RwaStrategyPreview> {
    const ctx = resolveRWAContext(this.sdk, ca, this.logger);
    const redemptionGateway = ctx?.gateway;
    if (!redemptionGateway) {
      throw new Error(
        `cannot resolve redemption gateway for ${this.sdk.labelAddress(ca.underlying)} in ${this.sdk.labelAddress(ca.creditManager)}`,
      );
    }
    const priceUpdates = await this.sdk.accounts.getOnDemandPriceUpdates(
      ca,
      !this.config.updateReservePrices,
    );
    try {
      const { result: canLiquidate } = await this.client.pub.simulateContract({
        account: this.client.account,
        abi: [...securitizeLiquidatorHelperAbi, ...errorAbis],
        address: this.#helper.address,
        functionName: "canLiquidateViaStablecoins",
        args: [ca.creditAccount, redemptionGateway, priceUpdates],
      });
      this.logger.info(`can liquidate via stablecoins: ${canLiquidate}`);
      if (!canLiquidate) {
        this.logger.info(
          `account ${ca.creditAccount} cannot be liquidated via stablecoins yet`,
        );
        throw new LiquidationSkippedError(
          "not-liquidatable-via-stablecoins",
          "account cannot be liquidated via stablecoins",
        );
      }
    } catch (e) {
      throw new BaseError("cant preview rwa liquidation", {
        cause: e as Error,
      });
    }

    return {
      calls: [],
      redemptionGateway,
      priceUpdates,
      skipOnFailure: false,
    };
  }

  public async simulate(
    account: CreditAccountData,
    preview: RwaStrategyPreview,
  ): Promise<LiquidationRequest> {
    const to = this.#helper.address;
    const data = encodeFunctionData({
      abi: securitizeLiquidatorHelperAbi,
      functionName: "liquidateViaStablecoins",
      args: [
        account.creditAccount,
        preview.redemptionGateway,
        preview.priceUpdates,
      ],
    });
    await this.sdk.simulateCall(to, data, {
      account: this.client.account,
      abis: [securitizeLiquidatorHelperAbi, errorAbis],
    });
    return { to, data };
  }
}
