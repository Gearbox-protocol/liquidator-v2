import { LiquidationLifecycleError } from "./LiquidationLifecycleError.js";

/**
 * Writes that the liquidation depends on, e.g. approvals, failed
 */
export class PrepareLiquidationError extends LiquidationLifecycleError {
  override name = "PrepareLiquidationError";

  constructor(cause: unknown) {
    super("Preparing for liquidation", cause);
  }
}
