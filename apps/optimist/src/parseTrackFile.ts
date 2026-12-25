import type {
  Failure,
  OptimisticRecord,
  OptimisticResult,
} from "@gearbox-protocol/liquidator-v2-config";
import { json_parse } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import { InvalidLiquidatorOutputError } from "./errors";

/**
 * What optimist takes from the NDJSON track file of one liquidator
 */
export interface TrackFile {
  /** From the start record. Absent when the file has none */
  queued?: Address[];
  /** From the start record. Absent when the file has none */
  notApplicable?: Address[];
  /** One per result record, in file order */
  results: OptimisticResult[];
  /** The file ends with an end record that has no failure */
  finished: boolean;
  /** Failure of the end record */
  liquidatorFailure?: Failure;
}

/**
 * Parses the track file line by line, each line with the SDK's `json_parse`, so that
 * bigints are restored. A last line that is not valid JSON is dropped:
 * that is what a liquidator killed in the middle of an append leaves behind.
 * An invalid line anywhere else throws {@link InvalidLiquidatorOutputError}
 */
export function parseTrackFile(content: string): TrackFile {
  const lines = content.split("\n").map(l => l.trim());
  let last = lines.length - 1;
  while (last >= 0 && !lines[last]) {
    last--;
  }

  const file: TrackFile = { results: [], finished: false };
  for (let i = 0; i <= last; i++) {
    if (!lines[i]) {
      continue;
    }
    let record: OptimisticRecord;
    try {
      record = json_parse(lines[i]);
    } catch (e) {
      if (i === last) {
        break;
      }
      throw new InvalidLiquidatorOutputError(i + 1, undefined, e);
    }
    file.finished = false;
    switch (record.type) {
      case "start":
        file.queued = record.queued;
        file.notApplicable = record.notApplicable;
        break;
      case "result":
        file.results.push(record.result);
        break;
      case "end":
        file.finished = !record.failure;
        file.liquidatorFailure = record.failure;
        break;
      default:
        throw new InvalidLiquidatorOutputError(
          i + 1,
          `unknown record type '${(record as { type: unknown }).type}'`,
        );
    }
  }
  return file;
}
