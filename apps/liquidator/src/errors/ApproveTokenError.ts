import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Granting the ERC-20 allowance the liquidation pulls funds with failed
 */
export class ApproveTokenError extends LiquidatorError {
  override name = "ApproveTokenError";

  constructor(symbol: string, cause: unknown) {
    super(`Failed to approve ${symbol}: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
