import {
  BaseError,
  type Hex,
  type TransactionReceipt,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { describe, expect, it } from "vitest";
import { getTransactionHash } from "./getTransactionHash.js";
import { ReceiptLookupError } from "./ReceiptLookupError.js";
import { ReceiptTimeoutError } from "./ReceiptTimeoutError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";
import { TransactionSubmissionError } from "./TransactionSubmissionError.js";

const HASH: Hex = `0x${"ab".repeat(32)}`;

describe("getTransactionHash", () => {
  it("reads the hash of a mined revert", () => {
    const e = new TransactionRevertedError({
      transactionHash: HASH,
    } as TransactionReceipt);
    expect(getTransactionHash(e)).toBe(HASH);
  });

  it("reads the hash of a receipt timeout", () => {
    const e = new ReceiptTimeoutError(
      HASH,
      new WaitForTransactionReceiptTimeoutError({ hash: HASH }),
    );
    expect(getTransactionHash(e)).toBe(HASH);
  });

  it("reads the hash of a failed receipt lookup through wrappers", () => {
    const e = new Error("approve failed", {
      cause: new ReceiptLookupError(HASH, new Error("socket hang up")),
    });
    expect(getTransactionHash(e)).toBe(HASH);
  });

  it("has no hash when the transaction was not submitted", () => {
    expect(
      getTransactionHash(new TransactionSubmissionError(new Error("nonce"))),
    ).toBeUndefined();
    // viem's timeout names a hash, but only our errors say that it was submitted by us
    expect(
      getTransactionHash(
        new BaseError("wrapper", {
          cause: new WaitForTransactionReceiptTimeoutError({ hash: HASH }),
        }),
      ),
    ).toBeUndefined();
    expect(getTransactionHash("boom")).toBeUndefined();
  });
});
