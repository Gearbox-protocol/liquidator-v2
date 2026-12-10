import { nanoid } from "nanoid";
import type { Address } from "viem";

export interface TraceFileNameOptions {
  creditAccount?: Address;
  suffix?: string;
  json?: boolean;
}

/**
 * Name of the cast trace file: `<credit account>_<suffix>.trace`,
 * with a random part in place of whatever is missing
 */
export function traceFileName(opts: TraceFileNameOptions): string {
  const { creditAccount, suffix, json } = opts;
  const ext = json ? "json" : "trace";
  if (!creditAccount) {
    return `${nanoid()}.${ext}`;
  }
  return `${creditAccount.toLowerCase()}_${suffix ?? nanoid()}.${ext}`;
}
