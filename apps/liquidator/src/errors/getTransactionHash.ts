import { causeChain } from "@gearbox-protocol/cli-utils";
import type { Hex } from "viem";
import { ReceiptLookupError } from "./ReceiptLookupError.js";
import { ReceiptTimeoutError } from "./ReceiptTimeoutError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

/**
 * Hash of the submitted transaction that the error is about, if anywhere in its cause chain
 */
export function getTransactionHash(error: unknown): Hex | undefined {
  for (const e of causeChain(error)) {
    if (e instanceof TransactionRevertedError) {
      return e.receipt.transactionHash;
    }
    if (e instanceof ReceiptTimeoutError || e instanceof ReceiptLookupError) {
      return e.hash;
    }
  }
  return undefined;
}
