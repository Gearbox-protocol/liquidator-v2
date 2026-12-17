import { json_stringify } from "@gearbox-protocol/sdk/onchain";

import type { OptimisticRecord } from "./optimist.js";

/**
 * Turns a record into one line of the NDJSON track file, without the trailing line break.
 * Bigints are written in the SDK's tagged form, so the line must be read back with `json_parse`
 */
export function formatOptimisticRecord(
  record: OptimisticRecord<bigint>,
): string {
  // json_stringify indents by default, which would spread one record over many lines
  return json_stringify(record, 0);
}
