import type {
  ExecutionReport,
  OptimisticResult,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressMap, AddressSet } from "@gearbox-protocol/sdk/onchain";
import { type Address, getAddress } from "viem";

import { expectedAccounts } from "./expectedAccounts";
import { trackFailure } from "./trackFailure";

/**
 * Status of one account on one track. It is assembled from two sources:
 * the result the track wrote for this account, if it wrote one,
 * and the state of the track itself, which says what a missing result means
 */
export type AccountTrackStatus =
  /** From the account's result on the track: the track liquidated the account */
  | "success"
  /** From the account's result on the track: its `failure.code` is `skipped`, the track chose not to attempt the account */
  | "skipped"
  /** From the account's result on the track: a failure with any other code, the track attempted the account and the attempt failed */
  | "failed"
  /**
   * No result for the account, and it is in the track's `notApplicable`: no strategy of the track
   * applies to it, so the track could never have liquidated it. Holds even if the track failed later
   */
  | "not-applicable"
  /** No result for the account, and the track ran to the end: the track never reported the account */
  | "missing"
  /** No result for the account, and the track itself failed: it never got to the account, so the lack of a success says nothing */
  | "track-failed";

/**
 * One account on one track: the account's own result on that track,
 * put together with data about the track as a whole (its id, whether it failed, what its scanner queued)
 */
export interface AccountTrackResult {
  /** Track data: id of the track, as in `report.tracks` */
  trackId: string;
  /** Assembled from the account's result and the state of the track, see `AccountTrackStatus` */
  status: AccountTrackStatus;
  /**
   * Account data within the track: the result the track wrote for this account.
   * Present for `success`, `skipped` and `failed`; absent for `not-applicable`, `missing` and `track-failed`
   */
  result?: OptimisticResult;
  /**
   * Track data, set for `missing` only: whether the account is in the track's `TrackReport.queued`,
   * i.e. the scanner selected it but no result followed
   */
  queued?: boolean;
}

/**
 * One account across all tracks of one role: for each track, the account's result on it
 * put together with the state of that track. It only records what happened;
 * whether the account has to be reported is decided by `getAccountAlertStatus`
 */
export interface AccountTracks {
  account: Address;
  creditManager: Address;
  /** One entry per track of the role */
  tracks: AccountTrackResult[];
}

/**
 * What one track knows about the accounts as a whole
 */
interface TrackState {
  track: TrackReport;
  results: AddressMap<OptimisticResult>;
  queued: AddressSet;
  notApplicable: AddressSet;
  failure?: string;
}

/**
 * Returns one entry per account that has debt or has a result.
 * The report must already be filtered by role
 */
export function getAccountTracks(report: ExecutionReport): AccountTracks[] {
  const creditManagers = new AddressMap<Address>();
  for (const ca of expectedAccounts(report)) {
    creditManagers.upsert(ca.creditAccount, getAddress(ca.creditManager));
  }
  for (const r of report.results) {
    if (!creditManagers.has(r.account)) {
      creditManagers.upsert(r.account, getAddress(r.creditManager));
    }
  }

  const tracks = report.tracks.map(track => trackState(report, track));

  return creditManagers.entries().map(([account, creditManager]) => ({
    account,
    creditManager,
    tracks: tracks.map(t => accountTrackResult(t, account)),
  }));
}

function trackState(report: ExecutionReport, track: TrackReport): TrackState {
  const results = new AddressMap<OptimisticResult>();
  for (const r of report.results) {
    if (r.trackId === track.id && !results.has(r.account)) {
      results.upsert(r.account, r);
    }
  }
  return {
    track,
    results,
    queued: new AddressSet(track.queued),
    notApplicable: new AddressSet(track.notApplicable),
    failure: trackFailure(report, track),
  };
}

function accountTrackResult(
  state: TrackState,
  account: Address,
): AccountTrackResult {
  const trackId = state.track.id;
  const result = state.results.get(account);
  if (result) {
    if (!result.failure) {
      return { trackId, status: "success", result };
    }
    const status = result.failure.code === "skipped" ? "skipped" : "failed";
    return { trackId, status, result };
  }
  if (state.notApplicable.has(account)) {
    return { trackId, status: "not-applicable" };
  }
  if (state.failure) {
    return { trackId, status: "track-failed" };
  }
  return { trackId, status: "missing", queued: state.queued.has(account) };
}
