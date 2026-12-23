import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import { isTransactionReverted } from "./TransactionRevertedError.js";

/**
 * Setting a non-zero allowance to zero failed, for tokens such as USDT whose
 * `approve` rejects overwriting a non-zero allowance
 */
export class ResetAllowanceError extends LiquidatorError {
  override name = "ResetAllowanceError";

  constructor(symbol: string, cause: unknown) {
    super(
      isTransactionReverted(cause)
        ? `${symbol} allowance reset reverted`
        : `Failed to reset ${symbol} allowance: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
