import type { RevertedCall } from "@gearbox-protocol/liquidator-v2-config";
import { AddressMap, SimulationError } from "@gearbox-protocol/sdk/onchain";
import {
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  encodeFunctionData,
  type Hex,
  parseAbi,
  RawContractError,
  type TransactionReceipt,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { describe, expect, it } from "vitest";

import { getOptimisticError } from "./getOptimisticError.js";
import { LiquidationSkippedError } from "./LiquidationSkippedError.js";
import { ReceiptTimeoutError } from "./ReceiptTimeoutError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const TOKEN: Address = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error SafeTransferFailed()",
  "error InsufficientBalance(address token, uint256 amount)",
]);

function revertError(data: Hex): ContractFunctionRevertedError {
  return new ContractFunctionRevertedError({
    abi,
    data,
    functionName: "liquidateCreditAccount",
  });
}

function executionError(data: Hex): ContractFunctionExecutionError {
  return new ContractFunctionExecutionError(revertError(data), {
    abi,
    args: [FACADE, FACADE],
    contractAddress: FACADE,
    functionName: "liquidateCreditAccount",
  });
}

const safeTransferFailed = encodeErrorResult({
  abi,
  errorName: "SafeTransferFailed",
});

describe("getOptimisticError", () => {
  it("returns a skip thrown at the top of the chain", () => {
    const e = new LiquidationSkippedError(
      "zero-optimal-amount",
      "optimal liquidation amount is zero",
    );
    expect(getOptimisticError(e, { step: "preview" })).toEqual({
      code: "skipped",
      reason: "zero-optimal-amount",
      message: "optimal liquidation amount is zero",
    });
  });

  it("finds a skip wrapped in a BaseError", () => {
    const skip = new LiquidationSkippedError(
      "not-partially-liquidatable",
      "account cannot be partially liquidated",
    );
    const e = new BaseError("cant preview partial wallet liquidation", {
      cause: skip,
    });
    expect(getOptimisticError(e, { step: "preview" })).toEqual({
      code: "skipped",
      reason: "not-partially-liquidatable",
      message: "account cannot be partially liquidated",
    });
  });

  it("prefers a skip over the revert it wraps", () => {
    const e = new LiquidationSkippedError(
      "not-liquidatable",
      "credit account is not liquidatable",
      { cause: executionError(safeTransferFailed) },
    );
    expect(getOptimisticError(e, { step: "simulate" })).toMatchObject({
      code: "skipped",
      reason: "not-liquidatable",
    });
  });

  it("returns a decoded revert with its function and contract", () => {
    const e = new BaseError("outer", {
      cause: executionError(safeTransferFailed),
    });
    expect(getOptimisticError(e, { step: "simulate" })).toEqual({
      code: "reverted",
      step: "simulate",
      reverts: [
        {
          revert: "SafeTransferFailed",
          functionName: "liquidateCreditAccount",
          contract: FACADE,
        },
      ],
    });
  });

  it("labels the contract of a revert decoded by viem", () => {
    const labels = new AddressMap([[FACADE, "Gearbox::CreditFacadeV3"]]);
    expect(
      getOptimisticError(executionError(safeTransferFailed), { labels }),
    ).toMatchObject({
      reverts: [{ contract: FACADE, label: "Gearbox::CreditFacadeV3" }],
    });
  });

  it("prefers the reverts read from the trace", () => {
    const tracedReverts: RevertedCall[] = [
      {
        contract: FACADE,
        functionName: "liquidateCreditAccount",
        revert: "SafeTransferFailed",
      },
      { contract: TOKEN, functionName: "transfer", revert: "paused" },
    ];
    expect(
      getOptimisticError(executionError(safeTransferFailed), {
        step: "simulate",
        tracedReverts,
      }),
    ).toEqual({ code: "reverted", step: "simulate", reverts: tracedReverts });
  });

  it("falls back to the top-level revert when the trace has none", () => {
    expect(
      getOptimisticError(executionError(safeTransferFailed), {
        tracedReverts: [],
      }),
    ).toMatchObject({ reverts: [{ revert: "SafeTransferFailed" }] });
  });

  it("keeps revert arguments as decoded, bigints included", () => {
    const data = encodeErrorResult({
      abi,
      errorName: "InsufficientBalance",
      args: [FACADE, 10n ** 30n],
    });
    const result = getOptimisticError(executionError(data), {
      step: "simulate",
    });
    expect(result).toMatchObject({
      code: "reverted",
      reverts: [
        { revert: "InsufficientBalance", revertArgs: [FACADE, 10n ** 30n] },
      ],
    });
    if (result.code !== "reverted") {
      throw new Error("expected reverted");
    }
    expect(typeof result.reverts[0].revertArgs?.[1]).toBe("bigint");
  });

  it("uses the require message as the revert", () => {
    const data = encodeErrorResult({
      abi: parseAbi(["error Error(string)"]),
      errorName: "Error",
      args: ["not enough collateral"],
    });
    expect(
      getOptimisticError(executionError(data), { step: "simulate" }),
    ).toEqual({
      code: "reverted",
      step: "simulate",
      reverts: [
        {
          revert: "not enough collateral",
          functionName: "liquidateCreditAccount",
          contract: FACADE,
        },
      ],
    });
  });

  it("uses the selector of an error that is not in the ABI", () => {
    const data: Hex =
      "0x12345678000000000000000000000000000000000000000000000000000000000000002a";
    expect(
      getOptimisticError(executionError(data), { step: "send" }),
    ).toMatchObject({
      code: "reverted",
      step: "send",
      reverts: [{ revert: "0x12345678" }],
    });
  });

  it("reads the function and contract of an SDK simulation", () => {
    const callData = encodeFunctionData({
      abi,
      functionName: "liquidateCreditAccount",
      args: [FACADE, FACADE],
    });
    const e = new SimulationError(
      new RawContractError({ data: safeTransferFailed }),
      { to: FACADE, data: callData },
      [...abi],
    );
    expect(getOptimisticError(e, { step: "simulate" })).toEqual({
      code: "reverted",
      step: "simulate",
      reverts: [
        {
          revert: "SafeTransferFailed",
          functionName: "liquidateCreditAccount",
          contract: FACADE,
        },
      ],
    });
  });

  it("returns the traced reverts of a mined transaction", () => {
    const transactionHash: Hex = `0x${"ab".repeat(32)}`;
    const e = new TransactionRevertedError({
      transactionHash,
    } as TransactionReceipt);
    const tracedReverts: RevertedCall[] = [
      { contract: TOKEN, functionName: "transfer", revert: "paused" },
    ];
    expect(getOptimisticError(e, { tracedReverts })).toEqual({
      code: "tx-reverted",
      txHash: transactionHash,
      reverts: tracedReverts,
    });
  });

  it("returns tx-reverted for a mined transaction that reverted", () => {
    const transactionHash: Hex = `0x${"ab".repeat(32)}`;
    const e = new TransactionRevertedError({
      transactionHash,
    } as TransactionReceipt);
    expect(getOptimisticError(e, { step: "send" })).toEqual({
      code: "tx-reverted",
      txHash: transactionHash,
    });
  });

  it("uses the complete message of a receipt timeout, without the hash", () => {
    const transactionHash: Hex = `0x${"ab".repeat(32)}`;
    const e = new ReceiptTimeoutError(
      transactionHash,
      new WaitForTransactionReceiptTimeoutError({ hash: transactionHash }),
    );
    expect(getOptimisticError(e, { step: "send" })).toEqual({
      code: "other",
      step: "send",
      name: "ReceiptTimeoutError",
      message: "transaction submitted, but timed out waiting for its receipt",
    });
  });

  it("returns other with the step for a plain error", () => {
    const e = new Error(`no route found\n${"x".repeat(300)}`);
    expect(getOptimisticError(e, { step: "preview" })).toEqual({
      code: "other",
      step: "preview",
      name: "Error",
      message: "no route found",
    });
  });

  it("appends the name and first line of the direct cause to other", () => {
    const cause = new Error("no route found\nUSDC -> WETH");
    cause.name = "RouterError";
    const e = new BaseError("cant preview full liquidation", {
      cause: new BaseError("wrapper", { cause }),
    });
    expect(getOptimisticError(e, { step: "preview" })).toEqual({
      code: "other",
      step: "preview",
      name: "BaseError",
      message: "cant preview full liquidation: BaseError: wrapper",
    });
    expect(
      getOptimisticError(
        new BaseError("cant preview full liquidation", { cause }),
      ),
    ).toMatchObject({
      message: "cant preview full liquidation: RouterError: no route found",
    });
  });

  it("appends a cause that is not an error as text", () => {
    const e = new Error("boom", { cause: "socket hang up" });
    expect(getOptimisticError(e)).toMatchObject({
      code: "other",
      message: "boom: socket hang up",
    });
  });

  it("caps the message of other at 200 characters", () => {
    const result = getOptimisticError(new Error("x".repeat(300)));
    expect(result).toMatchObject({ code: "other", step: undefined });
    if (result.code !== "other") {
      throw new Error("expected other");
    }
    expect(result.message).toHaveLength(200);
  });
});
