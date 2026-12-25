import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ExecutionRevertedError,
  HttpRequestError,
  RpcError,
  RpcRequestError,
  TimeoutError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { causeChain } from "./causeChain.js";

/**
 * Foreign text longer than this is cut, e.g. an HTML error page returned by an RPC
 */
const MAX_FOREIGN_TEXT = 200;

/**
 * Native base of the errors thrown by the liquidator and the optimist.
 * Its message is built once, by the constructor of the subclass, and is complete:
 * it names the failed operation and its cause, without URLs, request bodies or hashes
 */
export abstract class LiquidatorError extends Error {
  override name = "LiquidatorError";

  /**
   * Explains any thrown value in one line that is safe to show in notifications:
   * the message of a {@link LiquidatorError}, or a summary of a foreign error
   */
  public static describe(value: unknown): string {
    return value instanceof LiquidatorError
      ? value.message
      : describeForeignError(value);
  }
}

/**
 * Walks the cause chain outermost first and stops at the first error it recognizes.
 * viem wrappers speak through their causes; plain errors on the way are kept as context
 */
function describeForeignError(value: unknown): string {
  const parts: string[] = [];
  let functionName: string | undefined;
  // short message of the innermost viem wrapper that is not followed by a recognized cause
  let wrapper: string | undefined;
  for (const item of causeChain(value)) {
    if (item instanceof LiquidatorError) {
      parts.push(item.message);
      wrapper = undefined;
      break;
    }
    const known = describeKnownError(item, functionName);
    if (known) {
      parts.push(known);
      wrapper = undefined;
      break;
    }
    if (item instanceof ContractFunctionExecutionError) {
      functionName = item.functionName;
    }
    if (item instanceof BaseError) {
      wrapper = item.shortMessage;
      continue;
    }
    if (wrapper) {
      parts.push(wrapper);
      wrapper = undefined;
    }
    parts.push(describeValue(item));
  }
  if (wrapper) {
    parts.push(wrapper);
  }

  const result: string[] = [];
  for (const part of parts.map(scrub)) {
    const previous = result.at(-1);
    if (part && !previous?.includes(part)) {
      result.push(part);
    }
  }
  return result.join(": ") || "unknown error";
}

function describeKnownError(
  item: unknown,
  functionName?: string,
): string | undefined {
  const subject = functionName ?? "call";
  if (item instanceof ContractFunctionRevertedError) {
    const revert = revertName(item);
    return revert ? `${subject} reverted: ${revert}` : `${subject} reverted`;
  }
  if (item instanceof ExecutionRevertedError) {
    const reason = /^Execution reverted with reason: (.*)\.$/s.exec(
      item.shortMessage,
    )?.[1];
    return reason ? `${subject} reverted: ${reason}` : `${subject} reverted`;
  }
  if (
    item instanceof BaseError &&
    item.name === "TransactionReceiptRevertedError"
  ) {
    return "transaction reverted";
  }
  if (item instanceof WaitForTransactionReceiptTimeoutError) {
    return "timed out waiting for the transaction receipt";
  }
  if (item instanceof TimeoutError) {
    return "RPC request timed out";
  }
  if (item instanceof HttpRequestError && item.status) {
    const details = item.details ? `: ${firstLine(item.details)}` : "";
    return `HTTP request failed with status ${item.status}${details}`;
  }
  if (item instanceof RpcRequestError || item instanceof RpcError) {
    const reason = firstLine(item.details || item.shortMessage);
    return `RPC error ${item.code}: ${reason}`;
  }
  return undefined;
}

/**
 * What a call reverted with: the custom error name, the `require` or panic message,
 * or the 4-byte selector of an error that is in none of the ABIs
 */
function revertName(e: ContractFunctionRevertedError): string | undefined {
  const { data, signature, raw } = e;
  // `Error(string)` and `Panic(uint256)` are not custom errors: what they say is in `reason`
  const isCustom =
    !!data?.errorName &&
    data.errorName !== "Error" &&
    data.errorName !== "Panic";
  const reason = e.reason?.replace(/^execution reverted:?\s*/, "") || undefined;
  return (
    (isCustom ? data?.errorName : undefined) ??
    reason ??
    data?.errorName ??
    signature ??
    raw?.slice(0, 10)
  );
}

function describeValue(item: unknown): string {
  if (item instanceof Error) {
    return firstLine(item.message) || item.name;
  }
  if (typeof item === "object" && item !== null) {
    return "message" in item && typeof item.message === "string"
      ? firstLine(item.message)
      : "";
  }
  return firstLine(String(item));
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0].slice(0, MAX_FOREIGN_TEXT);
}

/**
 * Removes URLs, hashes and calldata, and the trailing period of viem messages
 */
function scrub(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/\S+/g, "")
    .replace(/"?\b0x[0-9a-fA-F]{64,}\b"?/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .replace(/\.$/, "");
}
