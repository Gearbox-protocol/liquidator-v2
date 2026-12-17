import type { Exemption } from "./exemptions";
import type { AccountTracks } from "./getAccountTracks";

/**
 * What is reported about one account
 */
export type AccountAlertStatus =
  /** Nothing to report: a liquidator can liquidate the account, every track that applies to it skipped it, or it is exempt */
  | "ok"
  /** No liquidator can liquidate the account and nothing exempts it. Becomes a `failed-account` finding */
  | "failed"
  /** The run cannot tell: a track failed or an exemption could not be consulted. Becomes an `unverified-account` finding */
  | "unverified";

export function getAccountAlertStatus(
  account: AccountTracks,
  exemptions: Exemption[],
): AccountAlertStatus {
  // A track that has no strategy for the account could never have liquidated it,
  // so it takes no part in the decision
  const trackStatuses = new Set(
    account.tracks.map(t => t.status).filter(s => s !== "not-applicable"),
  );
  const exemptionStatuses = new Set(exemptions.map(e => e.check(account)));

  // Some liquidator can liquidate it
  if (trackStatuses.has("success")) return "ok";
  // Something outside the liquidators explains the failure
  if (exemptionStatuses.has("exempt")) return "ok";
  // A track died before it reached the account, and it might have liquidated it
  if (trackStatuses.has("track-failed")) return "unverified";
  // Every track that applies reached the account and chose not to attempt it
  if (
    trackStatuses.size > 0 &&
    !trackStatuses.has("failed") &&
    !trackStatuses.has("missing")
  )
    return "ok";
  // An exemption that might apply could not be consulted
  if (exemptionStatuses.has("unknown")) return "unverified";
  // A track failed on the account or missed it, or no track applies to it at all
  return "failed";
}
