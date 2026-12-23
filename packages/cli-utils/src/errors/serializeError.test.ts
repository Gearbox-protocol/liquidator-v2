import {
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  type Hex,
  HttpRequestError,
  InternalRpcError,
  parseAbi,
  RpcRequestError,
} from "viem";
import { describe, expect, it } from "vitest";

import { type SerializedError, serializeError } from "./serializeError.js";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const URL = "https://rpc.example.com/v2/secretkey123";
const CALLDATA: Hex = `0x5d7f5c1f${"00".repeat(64)}`;
const BODY = {
  method: "eth_call",
  params: [{ to: FACADE, data: CALLDATA }],
};

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error InsufficientBalance(address token, uint256 amount)",
]);

function executionError(): ContractFunctionExecutionError {
  return new ContractFunctionExecutionError(
    new ContractFunctionRevertedError({
      abi,
      data: encodeErrorResult({
        abi,
        errorName: "InsufficientBalance",
        args: [FACADE, 10n ** 30n],
      }),
      functionName: "liquidateCreditAccount",
    }),
    {
      abi,
      args: [FACADE, FACADE],
      contractAddress: FACADE,
      functionName: "liquidateCreditAccount",
      sender: FACADE,
    },
  );
}

function toJson(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

function asError(value: unknown): SerializedError {
  return value as SerializedError;
}

describe("serializeError", () => {
  it("keeps call context and revert details of nested viem errors, without ABIs and boilerplate", () => {
    const e = new BaseError("simulation of liquidateCreditAccount failed", {
      cause: executionError(),
      name: "SimulationError",
    });
    const result = asError(serializeError(e));
    const json = toJson(result);

    expect(result.type).toBe("SimulationError");
    expect(result.message).toBe("simulation of liquidateCreditAccount failed");
    const execution = asError(result.cause);
    expect(execution).toMatchObject({
      type: "ContractFunctionExecutionError",
      contractAddress: FACADE,
      functionName: "liquidateCreditAccount",
      args: [FACADE, FACADE],
      sender: FACADE,
    });
    expect(execution.message).toContain("Contract Call:");
    const reverted = asError(execution.cause);
    expect(reverted).toMatchObject({
      type: "ContractFunctionRevertedError",
      data: { errorName: "InsufficientBalance", args: [FACADE, 10n ** 30n] },
    });
    expect(reverted.raw).toMatch(/^0x/);

    for (const absent of [
      '"abi"',
      '"abiItem"',
      "Docs:",
      "viem.sh",
      "Version:",
      "viem@",
      '"docsPath"',
      '"metaMessages"',
      '"shortMessage"',
      '"formattedArgs"',
    ]) {
      expect(json).not.toContain(absent);
    }
  });

  it("keeps request bodies and drops endpoint URLs", () => {
    const e = new InternalRpcError(
      new RpcRequestError({
        body: BODY,
        error: { code: -32000, message: "header not found" },
        url: URL,
      }),
    );
    const result = asError(serializeError(e));
    const json = toJson(result);

    expect(result).toMatchObject({ type: "InternalRpcError", code: -32000 });
    expect(result.message).toBe("An internal error was received.");
    const request = asError(result.cause);
    expect(request).toMatchObject({ type: "RpcRequestError", code: -32000 });
    expect(request.message).toContain(`Request body: `);
    expect(request.message).toContain(CALLDATA);
    expect(request.cause).toEqual({
      code: -32000,
      message: "header not found",
    });
    expect(json).not.toContain(URL);
    expect(json).not.toContain("rpc.example.com");
    expect(json).not.toContain("URL:");
  });

  it("keeps the details of a viem error that has no cause", () => {
    const e = new HttpRequestError({
      body: BODY,
      details: "Too Many Requests",
      status: 429,
      url: URL,
    });
    const result = asError(serializeError(e));
    expect(result).toMatchObject({ status: 429, details: "Too Many Requests" });
    expect(result.message).toContain(CALLDATA);
    expect(toJson(result)).not.toContain(URL);
  });

  it("keeps transaction hashes", () => {
    const hash: Hex = `0x${"ab".repeat(32)}`;
    const e = new Error("liquidation failed", {
      cause: new BaseError(`Transaction with hash "${hash}" reverted.`, {
        name: "TransactionReceiptRevertedError",
      }),
    });
    const result = asError(serializeError(e));
    expect(asError(result.cause)).toMatchObject({
      type: "TransactionReceiptRevertedError",
      message: `Transaction with hash "${hash}" reverted.`,
    });
  });

  it("heads stack frames with the first line of the cleaned message", () => {
    const e = executionError();
    const result = asError(serializeError(e));
    const [header, ...frames] = result.stack?.split("\n") ?? [];
    expect(header).toBe(`ContractFunctionExecutionError: ${e.shortMessage}`);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every(f => /^\s+at /.test(f))).toBe(true);
  });

  it("removes viem boilerplate from messages of plain wrappers", () => {
    const e = new Error(`cant preview: ${executionError().message}`);
    e.name = "RouterError";
    const result = asError(serializeError(e));
    expect(result.type).toBe("RouterError");
    expect(result.message).toContain("cant preview: The contract function");
    expect(result.message).toContain("Contract Call:");
    expect(result.message).not.toContain("Docs:");
    expect(result.message).not.toContain("Version:");
  });

  it("uses the class name of an error subclass that does not set its name", () => {
    class MyError extends Error {}
    expect(asError(serializeError(new MyError("x"))).type).toBe("MyError");
  });

  it("does not modify the error", () => {
    const e = executionError();
    const wrapper = new Error("wrapper", { cause: e });
    const keys = Reflect.ownKeys(e);
    const wrapperKeys = Reflect.ownKeys(wrapper);
    const message = e.message;

    serializeError(wrapper);

    expect(Reflect.ownKeys(e)).toEqual(keys);
    expect(Reflect.ownKeys(wrapper)).toEqual(wrapperKeys);
    expect(e.abi).toBe(abi);
    expect(e.message).toBe(message);
  });

  it("terminates on cyclic causes and properties", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    a.cause = b;
    Object.assign(b, { self: b, other: a });
    const result = asError(serializeError(a));
    expect(result.message).toBe("a");
    const cause = asError(result.cause);
    expect(cause).toMatchObject({
      message: "b",
      self: "[Circular]",
      other: "[Circular]",
    });
    expect(cause.cause).toBeUndefined();
  });

  it("serializes errors in properties", () => {
    const e = Object.assign(new Error("outer"), {
      errors: [new Error("first"), "second"],
    });
    expect(serializeError(e)).toMatchObject({
      errors: [{ type: "Error", message: "first" }, "second"],
    });
  });

  it("returns values that are not errors, without ABIs", () => {
    expect(serializeError("boom")).toBe("boom");
    expect(serializeError(42)).toBe(42);
    expect(serializeError(null)).toBe(null);
    expect(
      serializeError({ code: 1, abi, nested: { abiItem: 1, x: 2 } }),
    ).toEqual({
      code: 1,
      nested: { x: 2 },
    });
  });
});
