import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { Hex } from "viem";

/**
 * The transaction was submitted, but requests for its receipt failed for a reason other than a timeout
 */
export class ReceiptLookupError extends LiquidatorError {
  override name = "ReceiptLookupError";
  public readonly hash: Hex;

  constructor(hash: Hex, cause: unknown) {
    super(
      `transaction submitted, but failed to get its receipt: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
    this.hash = hash;
  }
}
