import { causeChain, LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { TransactionReceipt } from "viem";

/**
 * The transaction was mined and reverted
 */
export class TransactionRevertedError extends LiquidatorError {
  override name = "TransactionRevertedError";
  public readonly receipt: TransactionReceipt;

  constructor(receipt: TransactionReceipt) {
    super("transaction reverted");
    this.receipt = receipt;
  }
}

/**
 * Whether the error is, or is caused by, a mined transaction that reverted
 */
export function isTransactionReverted(error: unknown): boolean {
  return causeChain(error).some(e => e instanceof TransactionRevertedError);
}
