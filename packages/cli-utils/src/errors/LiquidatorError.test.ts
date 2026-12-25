import {
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ExecutionRevertedError,
  encodeErrorResult,
  type Hex,
  HttpRequestError,
  InternalRpcError,
  parseAbi,
  RpcRequestError,
  TimeoutError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { describe, expect, it } from "vitest";

import { LiquidatorError } from "./LiquidatorError.js";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const URL = "https://rpc.example.com/v2/secretkey123";
const HASH: Hex = `0x${"ab".repeat(32)}`;
const CALLDATA: Hex = `0x5d7f5c1f${"00".repeat(64)}`;
const BODY = {
  method: "eth_call",
  params: [{ to: FACADE, data: CALLDATA }],
};

class TestError extends LiquidatorError {
  override name = "TestError";
}

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error SafeTransferFailed()",
  "error Error(string)",
  "error Panic(uint256)",
]);

function executionError(data: Hex): ContractFunctionExecutionError {
  return new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({
      abi,
      data,
      functionName: "liquidateCreditAccount",
    }),
    {
      abi,
      args: [FACADE, FACADE],
      contractAddress: FACADE,
      functionName: "liquidateCreditAccount",
    },
  );
}

function expectPublic(text: string): void {
  expect(text).not.toContain("https://");
  expect(text).not.toContain(HASH);
  expect(text).not.toContain(CALLDATA);
  expect(text).not.toContain("Request body");
  expect(text).not.toContain("viem@");
  expect(text).not.toContain("\n");
}

describe("LiquidatorError.describe", () => {
  it("returns the message of a liquidator error unchanged", () => {
    const e = new TestError("Failed to approve USDC: transaction reverted");
    expect(LiquidatorError.describe(e)).toBe(
      "Failed to approve USDC: transaction reverted",
    );
  });

  it("keeps the message of a liquidator error wrapped in a plain error", () => {
    const e = new Error("outer", {
      cause: new TestError("inner", { cause: new Error("ignored") }),
    });
    expect(LiquidatorError.describe(e)).toBe("outer: inner");
  });

  it("names the function and the custom error of a decoded revert", () => {
    const e = new BaseError("simulation failed", {
      cause: executionError(
        encodeErrorResult({ abi, errorName: "SafeTransferFailed" }),
      ),
    });
    const text = LiquidatorError.describe(e);
    expect(text).toBe("liquidateCreditAccount reverted: SafeTransferFailed");
    expectPublic(text);
  });

  it("uses the require message", () => {
    const e = executionError(
      encodeErrorResult({
        abi,
        errorName: "Error",
        args: ["not enough collateral"],
      }),
    );
    expect(LiquidatorError.describe(e)).toBe(
      "liquidateCreditAccount reverted: not enough collateral",
    );
  });

  it("uses the panic reason", () => {
    const e = executionError(
      encodeErrorResult({ abi, errorName: "Panic", args: [0x11n] }),
    );
    expect(LiquidatorError.describe(e)).toBe(
      "liquidateCreditAccount reverted: Arithmetic operation resulted in underflow or overflow",
    );
  });

  it("uses the selector of an error that is in none of the ABIs", () => {
    const e = executionError(`0x12345678${"00".repeat(31)}2a`);
    expect(LiquidatorError.describe(e)).toBe(
      "liquidateCreditAccount reverted: 0x12345678",
    );
  });

  it("uses the reason of a revert that viem did not decode", () => {
    const e = new BaseError("estimate gas failed", {
      cause: new ExecutionRevertedError({
        message: "execution reverted: boom",
      }),
    });
    expect(LiquidatorError.describe(e)).toBe("call reverted: boom");
  });

  it("describes an HTTP status without the URL and the request body", () => {
    const e = new HttpRequestError({
      body: BODY,
      details: "Too Many Requests",
      status: 429,
      url: URL,
    });
    const text = LiquidatorError.describe(e);
    expect(text).toBe("HTTP request failed with status 429: Too Many Requests");
    expectPublic(text);
  });

  it("describes a failed HTTP request by its cause", () => {
    const e = new HttpRequestError({
      body: BODY,
      url: URL,
      cause: new TypeError("fetch failed", {
        cause: new Error("connect ECONNREFUSED 127.0.0.1:8545"),
      }),
    });
    const text = LiquidatorError.describe(e);
    expect(text).toBe(
      "HTTP request failed: fetch failed: connect ECONNREFUSED 127.0.0.1:8545",
    );
    expectPublic(text);
  });

  it("describes an RPC error by its code and reason", () => {
    const rpc = new RpcRequestError({
      body: BODY,
      error: { code: -32000, message: "header not found" },
      url: URL,
    });
    expect(LiquidatorError.describe(rpc)).toBe(
      "RPC error -32000: header not found",
    );
    const text = LiquidatorError.describe(
      new Error("failed to read balances", {
        cause: new InternalRpcError(rpc),
      }),
    );
    expect(text).toBe(
      "failed to read balances: RPC error -32000: header not found",
    );
    expectPublic(text);
  });

  it("describes a request timeout", () => {
    const e = new TimeoutError({ body: BODY, url: URL });
    expect(LiquidatorError.describe(e)).toBe("RPC request timed out");
  });

  it("describes a receipt timeout without the hash", () => {
    const e = new WaitForTransactionReceiptTimeoutError({ hash: HASH });
    const text = LiquidatorError.describe(e);
    expect(text).toBe("timed out waiting for the transaction receipt");
    expectPublic(text);
  });

  it("describes a reverted receipt of the SDK without the hash", () => {
    const e = new BaseError(`Transaction with hash "${HASH}" reverted.`, {
      name: "TransactionReceiptRevertedError",
    });
    const text = LiquidatorError.describe(e);
    expect(text).toBe("transaction reverted");
    expectPublic(text);
  });

  it("removes hashes from viem messages it does not recognize", () => {
    const e = new BaseError(`transaction ${HASH} reverted`);
    expect(LiquidatorError.describe(e)).toBe("transaction reverted");
  });

  it("joins first lines of plain errors down the chain", () => {
    const e = new Error("no route found\nUSDC -> WETH", {
      cause: new Error(`router said: see ${URL}\nmore`),
    });
    const text = LiquidatorError.describe(e);
    expect(text).toBe("no route found: router said: see");
    expectPublic(text);
  });

  it("does not repeat a cause already included in the message", () => {
    const cause = new Error("socket hang up");
    const e = new Error(`request failed: ${cause.message}`, { cause });
    expect(LiquidatorError.describe(e)).toBe("request failed: socket hang up");
  });

  it("terminates on cyclic causes", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    a.cause = b;
    expect(LiquidatorError.describe(a)).toBe("a: b");
  });

  it("describes values that are not errors", () => {
    expect(LiquidatorError.describe("socket hang up\nstack")).toBe(
      "socket hang up",
    );
    expect(LiquidatorError.describe(42)).toBe("42");
    expect(LiquidatorError.describe({ message: "rpc down" })).toBe("rpc down");
    expect(LiquidatorError.describe({ foo: 1 })).toBe("unknown error");
    expect(LiquidatorError.describe(null)).toBe("unknown error");
    expect(LiquidatorError.describe(undefined)).toBe("unknown error");
    expect(LiquidatorError.describe(new Error(""))).toBe("Error");
  });
});
