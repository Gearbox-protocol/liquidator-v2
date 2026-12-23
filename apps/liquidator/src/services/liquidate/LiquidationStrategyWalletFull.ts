import type { WalletStrategyPreview } from "@gearbox-protocol/liquidator-v2-config";
import type { TxCall } from "@gearbox-protocol/sdk/model";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import { BuildLiquidationTxError } from "../../errors/index.js";
import LiquidationStrategyWalletBase from "./LiquidationStrategyWalletBase.js";
import type { MakeLiquidatableResult } from "./types.js";

/**
 * Liquidates a credit account with the liquidator's own funds: the debt is
 * repaid in underlying and all the account collateral is received by the
 * liquidator wallet.
 *
 * Applies to every account, RWA or not: the liquidation compressor picks the
 * path (credit facade directly, or a dedicated Midas/Securitize liquidator
 * contract).
 */
export default class LiquidationStrategyWalletFull extends LiquidationStrategyWalletBase<"wallet-full"> {
  public readonly kind = "wallet-full" as const;

  public readonly name = "wallet-full";

  protected readonly title = "Wallet liquidation";

  /**
   * Registers the dedicated Midas/Securitize liquidator contracts in the sdk,
   * so that the compressor's calldata targeting them can be stringified.
   */
  public override async launch(): Promise<void> {
    await this.sdk.liquidations.loadRWALiquidators();
  }

  protected async makeLiquidatableUnsafe(
    ca: CreditAccountData,
  ): Promise<MakeLiquidatableResult<"wallet-full">> {
    // is handled on optimistic runner level (funding, kyc and zero-lt scripts)
    return { account: ca };
  }

  protected async previewUnsafe(
    ca: CreditAccountData,
  ): Promise<WalletStrategyPreview<bigint>> {
    const liquidator = this.client.address;
    const ignoreReservePrices = !this.config.updateReservePrices;
    const details = await this.sdk.liquidations.getLiquidationDetails({
      creditAccount: ca.creditAccount,
      liquidator,
      ignoreReservePrices,
    });
    this.assertLiquidatorEligible(details);
    let rawTx: TxCall;
    try {
      rawTx = await this.sdk.liquidations.buildLiquidationTx({
        creditAccount: ca.creditAccount,
        liquidator,
        ignoreReservePrices,
      });
    } catch (e) {
      throw new BuildLiquidationTxError(e);
    }
    return this.walletPreview(details, rawTx);
  }
}
