import { causeChain } from "@gearbox-protocol/cli-utils";
import { ContractFunctionRevertedError, type Hex } from "viem";

/**
 * Whether anything down the cause chain is a call that reverted with exactly this data
 */
export function isRevertedWith(e: unknown, revertCode: Hex): boolean {
  const reverted = causeChain(e).find(
    (i): i is ContractFunctionRevertedError =>
      i instanceof ContractFunctionRevertedError,
  );
  return reverted?.raw === revertCode;
}
