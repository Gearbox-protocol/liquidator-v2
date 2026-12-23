import type { LiquidationFailure, RevertedCall } from "./optimist.js";

/**
 * Longest failure reason a Telegram message shows. Reports keep the whole reason
 */
export const MAX_REASON_LENGTH = 160;

/**
 * What one line about a failure is made of
 */
export interface FailureReason {
  /** What failed and why */
  reason: string;
  /** Call where the revert originated, when the reason does not name it, e.g. `USDC.transfer: paused` */
  origin?: string;
}

/**
 * The message of a liquidation failure, and the call where its revert originated.
 * The origin of a `reverted` failure is left out when it is the outermost call: its message already names it
 */
export function failureReason(failure: LiquidationFailure): FailureReason {
  const reason = failure.message;
  let originating: RevertedCall | undefined;
  if (failure.code === "reverted" && (failure.reverts?.length ?? 0) > 1) {
    originating = failure.reverts?.at(-1);
  } else if (failure.code === "tx-reverted") {
    originating = failure.reverts?.at(-1);
  }
  return originating
    ? { reason, origin: revertedCallSummary(originating) }
    : { reason };
}

/**
 * `CreditFacadeV3.liquidateCreditAccount: SafeTransferFailed`: without the arguments of the revert,
 * the address of the contract, or the `Gearbox::` or `Token::` prefix of its label
 */
function revertedCallSummary({
  label,
  functionName,
  revert,
}: RevertedCall): string {
  const contract = label?.replace(/^\w+::/, "");
  const call = [contract, functionName].filter(Boolean).join(".");
  return call ? `${call}: ${revert}` : revert;
}

/**
 * `reason (origin: call)`. Longer than `maxLength`, the end of the reason is cut first:
 * its beginning names the operation, and the origin is the call that reverted
 */
export function formatFailureReason(
  { reason, origin }: FailureReason,
  maxLength = Number.POSITIVE_INFINITY,
): string {
  const suffix = origin ? ` (origin: ${origin})` : "";
  const line = `${reason}${suffix}`;
  if (line.length <= maxLength) {
    return line;
  }
  const room = maxLength - suffix.length;
  // an origin this long would leave too little of the operation
  if (room < maxLength / 2) {
    return truncate(line, maxLength);
  }
  return `${truncate(reason, room)}${suffix}`;
}

function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
