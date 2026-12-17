import type {
  ExecutionReport,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressSet } from "@gearbox-protocol/sdk/onchain";

import { expectedAccounts } from "./expectedAccounts";

/**
 * Returns why the track did not run to the end, or `undefined` when it did.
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
    return `anvil exited with code ${track.anvil.exitCode}${oom}`;
  }
  if (track.liquidator && track.liquidator.exitCode !== 0) {
    return `liquidator exited with code ${track.liquidator.exitCode}`;
  }
  if (track.error) {
    return track.error;
  }
  if (track.liquidatorError) {
    return `liquidator failed: ${track.liquidatorError}`;
  }
  if (!track.finished) {
    return "liquidator did not finish";
  }
  const expected = expectedAccounts(report).length;
  if (!track.queued?.length && !track.notApplicable?.length && expected > 0) {
    return `scanned no accounts, expected ${expected}`;
  }
  return undefined;
}
