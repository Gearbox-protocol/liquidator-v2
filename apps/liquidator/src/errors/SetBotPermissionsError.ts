import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import { isTransactionReverted } from "./TransactionRevertedError.js";

/**
 * Optimistic mode only: granting the deleverage bot permissions on the account failed
 */
export class SetBotPermissionsError extends LiquidatorError {
  override name = "SetBotPermissionsError";

  constructor(cause: unknown) {
    super(
      isTransactionReverted(cause)
        ? "Deleverage bot permission update reverted"
        : `Failed to update deleverage bot permissions: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
