import type {
  LiquidationStep,
  OptimisticError,
  OptimisticRevertedError,
} from "@gearbox-protocol/liquidator-v2-config";
import { SimulationError } from "@gearbox-protocol/sdk/onchain";
import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
} from "viem";
import { LiquidationSkippedError } from "./LiquidationSkippedError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

/**
 * Turns an error thrown during an optimistic liquidation into its structured form
 * @param step step that was running when the error was thrown
 */
export function getOptimisticError(
  error: unknown,
  step?: LiquidationStep,
): OptimisticError {
  const chain = causeChain(error);

  // a skip can wrap a revert, and can itself be wrapped, e.g. in `BaseError("cant preview ...")`
  const skipped = findInChain(chain, LiquidationSkippedError);
  if (skipped) {
    return {
      code: "skipped",
      reason: skipped.reason,
      message: skipped.message,
    };
  }

  const reverted = findInChain(chain, ContractFunctionRevertedError);
  if (reverted) {
    return revertedError(reverted, chain, step);
  }

  const txReverted = findInChain(chain, TransactionRevertedError);
  if (txReverted) {
    return {
      code: "tx-reverted",
      txHash: txReverted.receipt.transactionHash,
    };
  }

  let message = firstLine(error);
  const cause = chain.at(1);
  if (cause !== undefined) {
    const causeName = cause instanceof Error ? `${cause.name}: ` : "";
    message = `${message}: ${causeName}${firstLine(cause)}`;
  }
  return {
    code: "other",
    step,
    name: error instanceof Error ? error.name : "unknown",
    message: message.slice(0, 200),
  };
}

function revertedError(
  reverted: ContractFunctionRevertedError,
  chain: unknown[],
  step?: LiquidationStep,
): OptimisticRevertedError {
  const { data, reason, signature, raw } = reverted;
  // `Error(string)` and `Panic(uint256)` are not custom errors: what they say is in `reason`
  const isCustom =
    !!data?.errorName &&
    data.errorName !== "Error" &&
    data.errorName !== "Panic";
  const revert =
    (isCustom ? data?.errorName : undefined) ??
    reason ??
    data?.errorName ??
    signature ??
    raw?.slice(0, 10) ??
    "unknown";
  const args = isCustom ? data?.args : undefined;

  const execution = findInChain(chain, ContractFunctionExecutionError);
  const simulation = findInChain(chain, SimulationError);
  return {
    code: "reverted",
    step,
    revert,
    revertArgs: args?.length ? args : undefined,
    functionName: execution?.functionName,
    contract: execution?.contractAddress ?? simulation?.request.to ?? undefined,
  };
}

/**
 * The error and every error down its `cause` chain, outermost first.
 * Unlike viem's `walk`, works on chains that start with a plain `Error`
 */
function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null) {
    if (chain.includes(current)) {
      break;
    }
    chain.push(current);
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return chain;
}

function findInChain<T>(
  chain: unknown[],
  ctor: abstract new (...args: never[]) => T,
): T | undefined {
  return chain.find((e): e is T => e instanceof ctor);
}

function firstLine(error: unknown): string {
  let message: string;
  if (error instanceof BaseError) {
    message = error.shortMessage;
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }
  return message.split("\n")[0];
}
