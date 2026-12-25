import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: redeeming the account's Securitize collateral on the fork failed
 */
export class RedeemCollateralError extends LiquidatorError {
  override name = "RedeemCollateralError";

  constructor(symbol: string, cause: unknown) {
    super(
      `Failed to redeem ${symbol} via Securitize: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
