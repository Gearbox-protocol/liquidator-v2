import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: increasing the account's debt on the fork failed
 */
export class InduceBadDebtError extends LiquidatorError {
  override name = "InduceBadDebtError";

  constructor(cause: unknown) {
    super(`Failed to induce bad debt: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
