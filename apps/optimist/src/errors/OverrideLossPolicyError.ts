import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Replacing the alias price feed of a token in the loss policy on the fork failed
 */
export class OverrideLossPolicyError extends LiquidatorError {
  override name = "OverrideLossPolicyError";

  /**
   * @param symbol Symbol of the token whose price feed is replaced, e.g. `weETH`
   * @param cause
   */
  constructor(symbol: string, cause: unknown) {
    super(
      `Failed to override the ${symbol} loss-policy price feed on the fork: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
