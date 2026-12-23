import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Finding the credit accounts to liquidate failed. Failures of the liquidations that follow are not scan failures
 */
export class ScanAccountsError extends LiquidatorError {
  override name = "ScanAccountsError";

  constructor(cause: unknown) {
    super(
      `Failed to scan credit accounts: ${LiquidatorError.describe(cause)}`,
      {
        cause,
      },
    );
  }
}
