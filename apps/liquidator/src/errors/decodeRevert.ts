import type { RevertedCall } from "@gearbox-protocol/liquidator-v2-config";
import type { ContractFunctionRevertedError } from "viem";

export type DecodedRevert = Pick<RevertedCall, "revert" | "revertArgs">;

/**
 * What a call reverted with, as viem decoded it: the custom error name and its arguments,
 * the `require` or panic message, or the 4-byte selector of an error that is in none of the ABIs
 */
export function decodeRevert(
  reverted: ContractFunctionRevertedError,
): DecodedRevert {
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
  return args?.length ? { revert, revertArgs: args } : { revert };
}
