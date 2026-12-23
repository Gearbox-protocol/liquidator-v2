import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { SkipReason } from "@gearbox-protocol/liquidator-v2-config";

/**
 * Thrown by a strategy that decides not to attempt an account
 */
export class LiquidationSkippedError extends LiquidatorError {
  override name = "LiquidationSkippedError";
  public readonly reason: SkipReason;

  constructor(reason: SkipReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}
