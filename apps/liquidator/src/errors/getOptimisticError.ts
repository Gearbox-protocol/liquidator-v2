import type {
  LiquidationStep,
  OptimisticError,
  RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  type AddressMap,
  SimulationError,
} from "@gearbox-protocol/sdk/onchain";
import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
} from "viem";
import { decodeRevert } from "./decodeRevert.js";
import { LiquidationSkippedError } from "./LiquidationSkippedError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

export interface GetOptimisticErrorOptions {
  /** Step that was running when the error was thrown */
  step?: LiquidationStep;
  /** Used to label the contract when the revert is not read from a trace */
  labels?: AddressMap<string>;
  /**
   * Calls on the path of the revert, read from the trace file.
   * When empty or absent, the revert is the top-level call that viem decoded
   */
  tracedReverts?: RevertedCall[];
}

/**
 * Turns an error thrown during an optimistic liquidation into its structured form
 */
export function getOptimisticError(
  error: unknown,
  options: GetOptimisticErrorOptions = {},
): OptimisticError {
  const { step, labels, tracedReverts } = options;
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
    return {
      code: "reverted",
      step,
      reverts: tracedReverts?.length
        ? tracedReverts
        : [topLevelRevert(reverted, chain, labels)],
    };
  }

  const txReverted = findInChain(chain, TransactionRevertedError);
  if (txReverted) {
    return {
      code: "tx-reverted",
      txHash: txReverted.receipt.transactionHash,
      ...(tracedReverts?.length ? { reverts: tracedReverts } : {}),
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

function topLevelRevert(
  reverted: ContractFunctionRevertedError,
  chain: unknown[],
  labels?: AddressMap<string>,
): RevertedCall {
  const execution = findInChain(chain, ContractFunctionExecutionError);
  const simulation = findInChain(chain, SimulationError);
  const contract =
    execution?.contractAddress ?? simulation?.request.to ?? undefined;
  const label = contract ? labels?.get(contract) : undefined;
  return {
    contract,
    label,
    functionName: execution?.functionName,
    ...decodeRevert(reverted),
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
