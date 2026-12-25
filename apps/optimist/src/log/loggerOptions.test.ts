import { CensoredString, CensoredURL } from "@gearbox-protocol/cli-utils";
import { type DestinationStream, type Logger, pino } from "pino";
import {
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  type Hex,
  parseAbi,
  RpcRequestError,
} from "viem";
import { beforeEach, describe, expect, it } from "vitest";

import { loggerOptions } from "./loggerOptions";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const SECRET = "longsecretvalue1";
const RPC_URL = `https://rpc.example.com/v2/${SECRET}`;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const CALLDATA: Hex = `0x5d7f5c1f${"00".repeat(64)}`;

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error SafeTransferFailed()",
]);

let lines: string[];
let logger: Logger;

beforeEach(() => {
  lines = [];
  const stream: DestinationStream = {
    write: (line: string) => {
      lines.push(line);
    },
  };
  const config = {
    logLevel: "debug" as const,
    originRPC: new CensoredURL(RPC_URL),
    token: new CensoredString(SECRET),
  };
  logger = pino(loggerOptions(config), stream);
});

function lastLine(): string {
  const line = lines.at(-1);
  if (!line) {
    throw new Error("nothing was logged");
  }
  return line;
}

describe("logged errors", () => {
  it("keep names, revert details, request bodies and hashes, without ABIs, URLs and boilerplate", () => {
    const e = new Error(`liquidator with key ${SECRET} failed`, {
      cause: new ContractFunctionExecutionError(
        new ContractFunctionRevertedError({
          abi,
          data: encodeErrorResult({ abi, errorName: "SafeTransferFailed" }),
          functionName: "liquidateCreditAccount",
          cause: new BaseError(`Transaction with hash "${HASH}" reverted.`, {
            name: "TransactionReceiptRevertedError",
          }),
        }),
        {
          abi,
          args: [FACADE, FACADE],
          contractAddress: FACADE,
          functionName: "liquidateCreditAccount",
        },
      ),
    });
    logger.error(e, "track failed");
    const line = lastLine();

    for (const absent of [
      '"abi"',
      '"abiItem"',
      "viem.sh",
      "Version: viem@",
      SECRET,
    ]) {
      expect(line).not.toContain(absent);
    }
    expect(line).toContain(HASH);
    expect(JSON.parse(line).err).toMatchObject({
      type: "Error",
      message: "liquidator with key ********ue1 failed",
      cause: {
        type: "ContractFunctionExecutionError",
        functionName: "liquidateCreditAccount",
        cause: {
          type: "ContractFunctionRevertedError",
          data: { errorName: "SafeTransferFailed" },
          cause: { type: "TransactionReceiptRevertedError" },
        },
      },
    });
  });

  it("are described when logged without a message", () => {
    logger.error(
      new RpcRequestError({
        body: { method: "eth_call", params: [{ to: FACADE, data: CALLDATA }] },
        error: { code: -32000, message: "header not found" },
        url: RPC_URL,
      }),
    );
    const line = lastLine();
    const entry = JSON.parse(line);

    expect(line).not.toContain("rpc.example.com");
    expect(line).not.toContain("URL:");
    expect(entry.msg).toBe("RPC error -32000: header not found");
    expect(entry.err.message).toContain(CALLDATA);
  });
});
