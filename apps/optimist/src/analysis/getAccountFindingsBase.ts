import type {
  AccountFindingBase,
  TrackFailure,
} from "@gearbox-protocol/liquidator-v2-config";
import { isAddressEqual } from "viem";

import type { TypedSDK } from "../types";
import { annotateAccount } from "./annotateAccount";
import { formatOptimisticError } from "./formatOptimisticError";
import type { AccountTrackResult, AccountTracks } from "./getAccountTracks";

/**
 * Everything an account finding says about the account, without `type` and `severe`.
 * The caller adds those two, because they depend on the alert status and the role
 */
export function getAccountFindingsBase(
  sdk: TypedSDK,
  account: AccountTracks,
): Omit<AccountFindingBase, "severe"> {
  const data = sdk.plugins.accounts.accounts.find(a =>
    isAddressEqual(a.creditAccount, account.account),
  );
  return {
    account: account.account,
    creditManager: account.creditManager,
    annotation: data ? annotateAccount(sdk, data) : undefined,
    failures: trackFailures(account.tracks),
  };
}

function trackFailures(tracks: AccountTrackResult[]): TrackFailure[] {
  if (tracks.every(t => t.status === "not-applicable")) {
    return [{ reason: "no liquidator has a strategy for this account" }];
  }
  return tracks.flatMap((t): TrackFailure[] => {
    if (t.status === "failed" && t.result?.error) {
      return [
        { trackId: t.trackId, reason: formatOptimisticError(t.result.error) },
      ];
    }
    if (t.status === "missing") {
      const reason = t.queued ? "not attempted" : "not discovered";
      return [{ trackId: t.trackId, reason }];
    }
    return [];
  });
}
