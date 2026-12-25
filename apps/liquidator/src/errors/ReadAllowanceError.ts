import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Reading the liquidator's balance of the token it pays with, and its allowance, failed
 */
export class ReadAllowanceError extends LiquidatorError {
  override name = "ReadAllowanceError";

  constructor(symbol: string, cause: unknown) {
    super(
      `Failed to read ${symbol} balance and allowance: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
