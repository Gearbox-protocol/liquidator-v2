import { LiquidationLifecycleError } from "./LiquidationLifecycleError.js";

/**
 * Optimistic mode only: creating the conditions that make the account liquidatable on the fork failed
 */
export class SetupLiquidationError extends LiquidationLifecycleError {
  override name = "SetupLiquidationError";

  constructor(cause: unknown) {
    super("Setting up liquidation", cause);
  }
}
