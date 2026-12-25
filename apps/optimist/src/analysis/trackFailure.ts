import type {
  ExecutionReport,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressSet } from "@gearbox-protocol/sdk/onchain";

import { expectedAccounts } from "./expectedAccounts";

/**
 * Returns why the track did not run to the end, or `undefined` when it did.
 * The reason comes first, the exit code of the liquidator follows in brackets, e.g.
 * `Failed to scan credit accounts: RPC request timed out (liquidator exited with code 1)`.
 * Accounts a failed track has no result for were never judged by it
 */
export function trackFailure(
  report: Pick<ExecutionReport, "results" | "sdkState">,
  track: TrackReport,
): string | undefined {
  const reason = failureReason(report, track);
  if (!reason || !track.queued?.length) {
    return reason;
  }
  const queued = new AddressSet(track.queued);
  const attempted = new AddressSet(
    report.results
      .filter(r => r.trackId === track.id && queued.has(r.account))
      .map(r => r.account),
  );
  return `${reason}, ${attempted.size} of ${queued.size} accounts attempted`;
}

function failureReason(
  report: Pick<ExecutionReport, "sdkState">,
  track: TrackReport,
): string | undefined {
  if (track.anvil) {
    const oom = track.anvil.oomKilled ? ", out of memory" : "";
    return `Anvil exited with code ${track.anvil.exitCode}${oom}`;
  }
  const message = track.failure?.message ?? track.liquidatorFailure?.message;
  const exitCode = track.liquidator?.exitCode;
  if (exitCode) {
    return message
      ? `${message} (liquidator exited with code ${exitCode})`
      : `Liquidator exited with code ${exitCode}`;
  }
  if (message) {
    return message;
  }
  if (!track.finished) {
    return "Liquidator did not finish";
  }
  const expected = expectedAccounts(report).length;
  if (!track.queued?.length && !track.notApplicable?.length && expected > 0) {
    return `Liquidator scanned no accounts, expected ${expected}`;
  }
  return undefined;
}
