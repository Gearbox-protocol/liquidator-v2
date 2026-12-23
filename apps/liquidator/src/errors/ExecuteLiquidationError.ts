import { LiquidationLifecycleError } from "./LiquidationLifecycleError.js";

/**
 * The liquidation transaction failed: it was not sent, its receipt did not arrive, or it reverted
 */
export class ExecuteLiquidationError extends LiquidationLifecycleError {
  override name = "ExecuteLiquidationError";

  constructor(cause: unknown) {
    super("Executing liquidation", cause);
  }
}
