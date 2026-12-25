import type { WalletPartialStrategyPreview } from "@gearbox-protocol/liquidator-v2-config";
import type { TxCall } from "@gearbox-protocol/sdk/model";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import {
  BuildLiquidationTxError,
  LiquidationSkippedError,
} from "../../errors/index.js";
import LiquidationStrategyWalletBase from "./LiquidationStrategyWalletBase.js";
import { OptimisticLTs } from "./OptimisticLTs.js";
import type { ISetupSnapshot, MakeLiquidatableResult } from "./types.js";

/**
 * Partially liquidates a credit account with the liquidator's own funds: part
 * of the debt is repaid in underlying in exchange for discounted collateral
 * sent to the liquidator wallet, via the credit facade directly.
 */
export default class LiquidationStrategyWalletPartial extends LiquidationStrategyWalletBase<"wallet-partial"> {
  public readonly kind = "wallet-partial" as const;

  public readonly name = "wallet-partial";

  protected readonly title = "Partial wallet liquidation";

  #lts = new OptimisticLTs();

  protected async makeLiquidatableUnsafe(
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ): Promise<MakeLiquidatableResult<"wallet-partial">> {
    return this.#lts.lower(ca, 9990n, snapshot);
  }

  protected async previewUnsafe(
    ca: CreditAccountData,
  ): Promise<WalletPartialStrategyPreview<bigint>> {
    const liquidator = this.client.address;
    const ignoreReservePrices = !this.config.updateReservePrices;
    this.#lts.apply(ca);
    try {
      const details = await this.sdk.liquidations.getPartialLiquidationDetails({
        creditAccount: ca.creditAccount,
        liquidator,
        ignoreReservePrices,
      });
      if (!details.isPartiallyLiquidatable) {
        throw new LiquidationSkippedError(
          "not-partially-liquidatable",
          "account cannot be partially liquidated",
        );
      }
      this.assertLiquidatorEligible(details);
      let rawTx: TxCall;
      try {
        rawTx = await this.sdk.liquidations.buildPartialLiquidationTx({
          creditAccount: ca.creditAccount,
          liquidator,
          ignoreReservePrices,
        });
      } catch (e) {
        throw new BuildLiquidationTxError(e);
      }
      const [seized] = details.receivedAssets;
      return {
        ...this.walletPreview(details, rawTx),
        assetOut: seized.token.address,
        amountOut: seized.value,
        repaidAmount: details.repaymentAmount.value,
        estimatedProfit: details.estimatedProfit.value,
      };
    } finally {
      this.#lts.revert(ca);
    }
  }
}
