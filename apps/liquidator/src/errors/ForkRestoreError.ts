import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The fork could not be reverted to the snapshot taken for an account,
 * so the next account would be liquidated on top of its leftovers
 */
export class ForkRestoreError extends LiquidatorError {
  override name = "ForkRestoreError";

  constructor(cause: unknown) {
    super(
      `Failed to restore the fork after liquidation: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
