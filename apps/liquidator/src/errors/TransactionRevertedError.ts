import { LiquidatorError } from "@gearbox-protocol/cli-utils";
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
