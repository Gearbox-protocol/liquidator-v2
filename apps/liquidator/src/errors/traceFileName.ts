import { nanoid } from "nanoid";
import type { Address } from "viem";

export interface TraceFileNameOptions {
  creditAccount?: Address;
  suffix?: string;
}

/**
 * Name of the cast json trace file: `<credit account>_<suffix>.json`,
 * with a random part in place of whatever is missing
 */
export function traceFileName(opts: TraceFileNameOptions): string {
  const { creditAccount, suffix } = opts;
  if (!creditAccount) {
    return `${nanoid()}.json`;
  }
  return `${creditAccount.toLowerCase()}_${suffix ?? nanoid()}.json`;
}
