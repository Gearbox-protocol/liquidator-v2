import { LiquidationLifecycleError } from "./LiquidationLifecycleError.js";

/**
 * Gathering what the liquidation needs (route, amounts, price updates) failed
 */
export class PreviewLiquidationError extends LiquidationLifecycleError {
  override name = "PreviewLiquidationError";

  /**
   * @param liquidation What is previewed, e.g. `Partial liquidation`
   * @param cause
   */
  constructor(liquidation: string, cause: unknown) {
    super(`${liquidation} preview`, cause);
  }
}
