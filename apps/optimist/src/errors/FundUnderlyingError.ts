import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Dealing an underlying token to the liquidator addresses failed
 */
export class FundUnderlyingError extends LiquidatorError {
  override name = "FundUnderlyingError";

  /**
   * @param symbol Symbol of the underlying, e.g. `USDC`
   * @param cause
   */
  constructor(symbol: string, cause: unknown) {
    super(
      `Failed to fund the liquidator with ${symbol}: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
