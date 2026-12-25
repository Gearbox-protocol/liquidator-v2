import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { Hex } from "viem";

/**
 * The transaction was submitted, but its receipt did not arrive in time.
 * It may still be mined later
 */
export class ReceiptTimeoutError extends LiquidatorError {
  override name = "ReceiptTimeoutError";
  public readonly hash: Hex;

  constructor(hash: Hex, cause: unknown) {
    super("transaction submitted, but timed out waiting for its receipt", {
      cause,
    });
    this.hash = hash;
  }
}
