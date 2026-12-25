import { causeChain, LiquidatorError } from "@gearbox-protocol/cli-utils";
import type {
  LiquidationFailure,
  RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  type AddressMap,
  SimulationError,
} from "@gearbox-protocol/sdk/onchain";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { decodeRevert } from "./decodeRevert.js";
import { LiquidationSkippedError } from "./LiquidationSkippedError.js";
import { ReceiptTimeoutError } from "./ReceiptTimeoutError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

export interface GetLiquidationFailureOptions {
  /** Used to label the contract when the revert is not read from a trace */
  labels?: AddressMap<string>;
  /**
   * Calls on the path of the revert, read from the trace file.
   * When empty or absent, the revert is the top-level call that viem decoded
   */
  tracedReverts?: RevertedCall[];
}

/**
 * Turns an error thrown while liquidating an account into its serialized form.
 * The message is the error's own; the cause chain decides the code
 */
export function getLiquidationFailure(
  error: unknown,
  options: GetLiquidationFailureOptions = {},
): LiquidationFailure {
  const { labels, tracedReverts } = options;
  const chain = causeChain(error);
  const message = LiquidatorError.describe(error);

  // a skip can wrap a revert, and can itself be wrapped in the error of the liquidation phase
  const skipped = findInChain(chain, LiquidationSkippedError);
  if (skipped) {
    return { code: "skipped", reason: skipped.reason, message };
  }

  const reverted = findInChain(chain, ContractFunctionRevertedError);
  if (reverted) {
    const reverts = tracedReverts?.length
      ? tracedReverts
      : [topLevelRevert(reverted, chain, labels)];
    return { code: "reverted", message, reverts };
  }

  if (findInChain(chain, TransactionRevertedError)) {
    return tracedReverts?.length
      ? { code: "tx-reverted", message, reverts: tracedReverts }
      : { code: "tx-reverted", message };
  }

  if (
    findInChain(chain, ReceiptTimeoutError) ||
    findInChain(chain, WaitForTransactionReceiptTimeoutError)
  ) {
    return { code: "receipt-timeout", message };
  }
  return { code: "other", message };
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

function findInChain<T>(
  chain: unknown[],
  ctor: abstract new (...args: never[]) => T,
): T | undefined {
  return chain.find((e): e is T => e instanceof ctor);
}
