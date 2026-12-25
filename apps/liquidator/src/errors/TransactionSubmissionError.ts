import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The transaction was not submitted: preparing, signing or broadcasting it failed
 */
export class TransactionSubmissionError extends LiquidatorError {
  override name = "TransactionSubmissionError";

  constructor(cause: unknown) {
    super(`failed to send transaction: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
