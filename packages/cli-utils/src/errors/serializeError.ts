import { BaseError } from "viem";
import { causeChain } from "./causeChain.js";

/**
 * Error as written to logs
 */
export interface SerializedError {
  type: string;
  message: string;
  stack?: string;
  cause?: unknown;
  [key: string]: unknown;
}

/**
 * Properties that are dropped from logged errors at any depth: ABIs
 */
const ABI_KEYS = new Set(["abi", "abis", "abiItem"]);

/**
 * Error properties that are written separately, or that only repeat what is
 * already logged: viem boilerplate, endpoint URLs, and the request body that viem
 * also prints in its message
 */
const ERROR_KEYS = new Set([
  ...ABI_KEYS,
  "body",
  "cause",
  "details",
  "docsPath",
  "formattedArgs",
  "headers",
  "message",
  "metaMessages",
  "name",
  "shortMessage",
  "stack",
  "url",
  "version",
]);

/**
 * Lines of viem messages that are dropped: links to docs, library version and endpoint URLs
 */
const BOILERPLATE_LINE = /^\s*(?:Docs: |Version: viem@|URL: )/;

const MAX_DEPTH = 10;

/**
 * Turns an error into a plain object for logging, as pino's `err` serializer.
 * Every error of the cause chain is serialized with its own name, message, stack frames
 * and properties, including request bodies and transaction hashes.
 * ABIs, endpoint URLs and viem boilerplate are dropped.
 * The error itself is not modified, so it can still be traced or replayed after logging
 */
export function serializeError(value: unknown): unknown {
  return serializeValue(value, new Set(), 0);
}

function serializeErrorChain(
  error: Error,
  seen: Set<unknown>,
  depth: number,
): SerializedError {
  const chain = causeChain(error);
  for (const item of chain) {
    seen.add(item);
  }
  try {
    let cause: unknown;
    for (let i = chain.length - 1; i > 0; i--) {
      const serialized = serializeCause(chain[i], seen, depth);
      if (cause !== undefined && isRecord(serialized)) {
        serialized.cause = cause;
      }
      cause = serialized;
    }
    const result = serializeOne(error, seen, depth);
    if (cause !== undefined) {
      result.cause = cause;
    }
    return result;
  } finally {
    for (const item of chain) {
      seen.delete(item);
    }
  }
}

/**
 * A cause that is not an error, such as the JSON-RPC error object under viem's `RpcRequestError`,
 * is copied without its own `cause`, which is serialized as the next link of the chain
 */
function serializeCause(
  item: unknown,
  seen: Set<unknown>,
  depth: number,
): unknown {
  if (item instanceof Error) {
    return serializeOne(item, seen, depth);
  }
  if (typeof item !== "object" || item === null || !isPlainObject(item)) {
    return item;
  }
  const result: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(item)) {
    if (key !== "cause" && !ABI_KEYS.has(key)) {
      result[key] = serializeValue(v, seen, depth + 1);
    }
  }
  return result;
}

function serializeOne(
  error: Error,
  seen: Set<unknown>,
  depth: number,
): SerializedError {
  const type =
    error.name && error.name !== "Error"
      ? error.name
      : error.constructor?.name || "Error";
  const message = errorMessage(error);
  const result: SerializedError = { type, message };
  const stack = errorStack(error, type, message);
  if (stack) {
    result.stack = stack;
  }
  // `details` of viem errors repeats the message of their cause, unless there is none
  if (error instanceof BaseError && error.details && !error.cause) {
    result.details = error.details;
  }
  for (const key of Object.keys(error)) {
    if (!ERROR_KEYS.has(key)) {
      result[key] = serializeValue(
        (error as unknown as Record<string, unknown>)[key],
        seen,
        depth + 1,
      );
    }
  }
  return result;
}

function serializeValue(
  value: unknown,
  seen: Set<unknown>,
  depth: number,
): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  if (depth > MAX_DEPTH) {
    return "[Truncated]";
  }
  if (value instanceof Error) {
    return serializeErrorChain(value, seen, depth);
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map(v => serializeValue(v, seen, depth + 1));
    }
    if (!isPlainObject(value)) {
      return value;
    }
    const result: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (!ABI_KEYS.has(key)) {
        result[key] = serializeValue(v, seen, depth + 1);
      }
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

/**
 * Message without viem boilerplate.
 * For viem errors, it is the short message followed by meta messages, such as
 * contract call arguments and request body, unless they are the meta messages of the cause
 */
function errorMessage(error: Error): string {
  let text = error.message;
  if (error instanceof BaseError) {
    const inherited =
      error.cause instanceof BaseError &&
      error.cause.metaMessages === error.metaMessages;
    const meta = inherited ? [] : (error.metaMessages ?? []);
    text = [error.shortMessage, ...meta].join("\n");
  }
  return text
    .split("\n")
    .filter(line => !BOILERPLATE_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Stack frames headed by the first line of the cleaned message.
 * The stack of an error starts with its full message, which is not repeated
 */
function errorStack(
  error: Error,
  type: string,
  message: string,
): string | undefined {
  if (typeof error.stack !== "string") {
    return undefined;
  }
  const lines = error.stack.split("\n");
  const firstFrame = lines.findIndex(line => /^\s+at /.test(line));
  if (firstFrame === -1) {
    return undefined;
  }
  const header = `${type}: ${message.split("\n")[0]}`;
  return [header, ...lines.slice(firstFrame)].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
