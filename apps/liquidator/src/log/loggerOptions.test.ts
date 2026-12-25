import { CensoredString, CensoredURL } from "@gearbox-protocol/cli-utils";
import { SimulationError } from "@gearbox-protocol/sdk/onchain";
import { type DestinationStream, type Logger, pino } from "pino";
import {
  type Address,
  ContractFunctionExecutionError,
  encodeErrorResult,
  encodeFunctionData,
  type Hex,
  HttpRequestError,
  InternalRpcError,
  parseAbi,
  RawContractError,
  RpcRequestError,
  type TransactionReceipt,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ReceiptTimeoutError } from "../errors/ReceiptTimeoutError.js";
import { TransactionRevertedError } from "../errors/TransactionRevertedError.js";
import { initCensor } from "./censor.js";
import { loggerOptions } from "./loggerOptions.js";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const SECRET = "longsecretvalue1";
const RPC_URL = `https://rpc.example.com/v2/${SECRET}`;
const HASH: Hex = `0x${"ab".repeat(32)}`;

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error SafeTransferFailed()",
]);
const callData = encodeFunctionData({
  abi,
  functionName: "liquidateCreditAccount",
  args: [FACADE, FACADE],
});
const BODY = { method: "eth_call", params: [{ to: FACADE, data: callData }] };

let lines: string[];
let logger: Logger;

beforeAll(() => {
  initCensor({
    rpc: new CensoredURL(RPC_URL),
    apiKey: new CensoredString(SECRET),
  });
});

afterAll(() => {
  initCensor({});
});

beforeEach(() => {
  lines = [];
  const stream: DestinationStream = {
    write: (line: string) => {
      lines.push(line);
    },
  };
  logger = pino(
    loggerOptions(() => ({})),
    stream,
  );
});

function lastLine(): string {
  const line = lines.at(-1);
  if (!line) {
    throw new Error("nothing was logged");
  }
  return line;
}

function expectQuiet(line: string): void {
  for (const absent of [
    '"abi"',
    '"abiItem"',
    "viem.sh",
    "Docs:",
    "Version: viem@",
    "URL:",
    "rpc.example.com",
    '"docsPath"',
    '"metaMessages"',
    '"shortMessage"',
    SECRET,
  ]) {
    expect(line).not.toContain(absent);
  }
}

function simulationError(): SimulationError {
  return new SimulationError(
    new RawContractError({
      data: encodeErrorResult({ abi, errorName: "SafeTransferFailed" }),
    }),
    { to: FACADE, data: callData },
    [...abi],
  );
}

describe("logged errors", () => {
  it("keep names, calldata and revert details of nested viem errors, without ABIs and boilerplate", () => {
    logger.error(simulationError(), "strategy failed");
    const line = lastLine();
    const entry = JSON.parse(line);

    expectQuiet(line);
    expect(entry.msg).toBe("strategy failed");
    expect(entry.err.type).toBe("SimulationError");
    expect(entry.err.request).toMatchObject({ to: FACADE, data: callData });
    expect(entry.err.stack).toMatch(/^SimulationError: simulation of /);
    expect(entry.err.cause).toMatchObject({
      type: "ContractFunctionExecutionError",
      contractAddress: FACADE,
      functionName: "liquidateCreditAccount",
      args: [FACADE, FACADE],
      cause: {
        type: "ContractFunctionRevertedError",
        data: { errorName: "SafeTransferFailed" },
      },
    });
  });

  it("leave the ABI of the logged error usable for tracing", () => {
    const e = simulationError();
    const keys = Reflect.ownKeys(e);
    logger.error(e, "strategy failed");

    expect(Reflect.ownKeys(e)).toEqual(keys);
    const execution = e.cause;
    if (!(execution instanceof ContractFunctionExecutionError)) {
      throw new Error("expected ContractFunctionExecutionError");
    }
    expect(
      encodeFunctionData({
        abi: execution.abi,
        args: execution.args,
        functionName: execution.functionName,
      }),
    ).toBe(callData);
  });

  it("keep request bodies of RPC errors and drop endpoint URLs", () => {
    const e = new Error("failed to read balances", {
      cause: new InternalRpcError(
        new RpcRequestError({
          body: BODY,
          error: { code: -32000, message: "header not found" },
          url: RPC_URL,
        }),
      ),
    });
    logger.warn(e, "periodic balance check failed");
    const line = lastLine();

    expectQuiet(line);
    expect(line).toContain(callData);
    expect(line).toContain("Request body:");
    expect(JSON.parse(line).err.cause).toMatchObject({
      type: "InternalRpcError",
      code: -32000,
      cause: {
        type: "RpcRequestError",
        cause: { message: "header not found" },
      },
    });
  });

  it("keep transaction hashes", () => {
    logger.error(
      new TransactionRevertedError({
        transactionHash: HASH,
        status: "reverted",
      } as TransactionReceipt),
      "liquidation failed",
    );
    const entry = JSON.parse(lastLine());
    expect(entry.err.type).toBe("TransactionRevertedError");
    expect(entry.err.receipt.transactionHash).toBe(HASH);

    logger.error(
      new ReceiptTimeoutError(
        HASH,
        new WaitForTransactionReceiptTimeoutError({ hash: HASH }),
      ),
    );
    const timeout = JSON.parse(lastLine());
    expect(timeout.msg).toBe(
      "transaction submitted, but timed out waiting for its receipt",
    );
    expect(timeout.err).toMatchObject({
      type: "ReceiptTimeoutError",
      hash: HASH,
      cause: { type: "WaitForTransactionReceiptTimeoutError" },
    });
    expect(timeout.err.cause.message).toContain(HASH);
  });

  it("censor configured secrets in messages of plain wrappers", () => {
    const e = new Error(`request with key ${SECRET} failed`, {
      cause: new Error(`retry at ${RPC_URL} failed`),
    });
    logger.error(e, "wrapped");
    const line = lastLine();
    expect(line).not.toContain(SECRET);
    expect(JSON.parse(line).err).toMatchObject({
      type: "Error",
      message: "request with key ********ue1 failed",
      cause: {
        type: "Error",
        message: "retry at https://rpc.example.com/****** failed",
      },
    });
  });

  it("are described when logged without a message", () => {
    logger.error(
      new HttpRequestError({
        body: BODY,
        details: "Too Many Requests",
        status: 429,
        url: RPC_URL,
      }),
    );
    const line = lastLine();
    const entry = JSON.parse(line);

    expectQuiet(line);
    expect(entry.msg).toBe(
      "HTTP request failed with status 429: Too Many Requests",
    );
    expect(entry.err).toMatchObject({ type: "HttpRequestError", status: 429 });
    expect(entry.err.message).toContain(callData);
  });

  it("terminate on cyclic causes", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    a.cause = b;
    logger.error(a, "cyclic");
    expect(JSON.parse(lastLine()).err).toMatchObject({
      message: "a",
      cause: { message: "b" },
    });
  });

  it("pass values that are not errors through, without ABIs", () => {
    logger.error({ err: "socket hang up" }, "not an error");
    expect(JSON.parse(lastLine()).err).toBe("socket hang up");

    logger.error({ err: { code: 3, abi } }, "error-like object");
    expect(JSON.parse(lastLine()).err).toEqual({ code: 3 });
  });
});
