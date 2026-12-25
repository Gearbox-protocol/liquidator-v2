import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: the liquidation transaction succeeded, but reading what it changed failed.
 * Not a failed liquidation
 */
export class MeasurementError extends LiquidatorError {
  override name = "MeasurementError";

  constructor(cause: unknown) {
    super(
      `Liquidation succeeded, but measuring the liquidation failed: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
