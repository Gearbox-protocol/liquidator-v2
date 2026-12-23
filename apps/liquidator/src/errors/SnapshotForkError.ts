import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: taking the fork snapshot of the account failed
 */
export class SnapshotForkError extends LiquidatorError {
  override name = "SnapshotForkError";

  constructor(cause: unknown) {
    super(`Failed to snapshot the fork: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
