import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * A phase of a liquidation failed. The message names the phase once, followed by
 * the complete message of what failed in it, e.g.
 * `Preparing for liquidation: Failed to approve USDC: transaction reverted`
 */
export abstract class LiquidationLifecycleError extends LiquidatorError {
  override name = "LiquidationLifecycleError";

  protected constructor(phase: string, cause: unknown) {
    super(`${phase}: ${LiquidatorError.describe(cause)}`, { cause });
  }
}
