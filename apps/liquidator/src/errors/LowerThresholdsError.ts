import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: lowering liquidation thresholds on the fork failed
 */
export class LowerThresholdsError extends LiquidatorError {
  override name = "LowerThresholdsError";

  constructor(cause: unknown) {
    super(
      `Failed to lower liquidation thresholds: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
