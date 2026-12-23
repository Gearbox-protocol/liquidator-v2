import { LiquidationLifecycleError } from "./LiquidationLifecycleError.js";

/**
 * Simulating the liquidation call failed
 */
export class SimulateLiquidationError extends LiquidationLifecycleError {
  override name = "SimulateLiquidationError";

  constructor(cause: unknown) {
    super("Simulating liquidation", cause);
  }
}
