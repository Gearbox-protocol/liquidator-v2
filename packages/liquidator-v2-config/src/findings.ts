import type { Address } from "viem";

import type { FailureReason } from "./failureReason.js";
import type { Failure } from "./optimist.js";
import type { TrackRole } from "./report.js";

/**
 * One line under an account: a liquidator that could not liquidate it, and why.
 * `reason` is the result's `failure` as `failureReason` splits it, or `not attempted`, or `not discovered`
 */
export interface TrackFailure extends FailureReason {
  /**
   * Id of the track, as in `report.tracks`. Absent when the reason is about every liquidator
   * of the role, e.g. none of them has a strategy for the account
   */
  trackId?: string;
}

interface FindingBase {
  /**
   * Whether the finding makes its message an alert. Decided by optimist when the finding
   * is created, so that no renderer has to know the rules
   */
  severe: boolean;
}

/**
 * Fields of a finding about one credit account. It holds what optimist concluded about
 * the account, and the addresses to look the rest up by.
 */
export interface AccountFindingBase extends FindingBase {
  account: Address;
  creditManager: Address;
  /** The single most relevant fact about the account's market */
  annotation?: string;
  /**
   * Tracks whose status for the account is `failed` or `missing`. `skipped`, `not-applicable`
   * and `track-failed` are not listed. When no track applies to the account at all,
   * it holds one entry without a `trackId` that says so
   */
  failures: TrackFailure[];
}

/**
 * No liquidator of the role can liquidate the account, and nothing exempts it
 */
export interface FailedAccountFinding extends AccountFindingBase {
  type: "failed-account";
}

/**
 * The run cannot tell whether the account can be liquidated:
 * a track failed before it reached it, or an exemption could not be consulted
 */
export interface UnverifiedAccountFinding extends AccountFindingBase {
  type: "unverified-account";
}

/**
 * A track did not run to the end
 */
export interface TrackFailedFinding extends FindingBase {
  type: "track-failed";
  /** Id of the track, as in `report.tracks` */
  trackId: string;
  /**
   * From `trackFailure`, the reason first, e.g.
   * `Failed to scan credit accounts: RPC request timed out (liquidator exited with code 1), 0 of 120 accounts attempted`
   */
  reason: string;
}

/**
 * The whitelist could not be loaded while some failed account may be on it
 */
export interface WhitelistUnavailableFinding extends FindingBase {
  type: "whitelist-unavailable";
  /** `ExecutionReport.whitelistFailure` */
  failure: Failure;
}

/**
 * Market checks threw for some failed accounts
 */
export interface MarketChecksFailedFinding extends FindingBase {
  type: "market-checks-failed";
  /** Number of accounts with a check result that has `failure` */
  accounts: number;
  /** Ids of the checks that threw, e.g. `midas-mf-one-liquidity` */
  checks: string[];
}

/**
 * A liquidator that should be able to liquidate while credit managers are paused cannot.
 * One finding per liquidator address
 */
export interface MissingPermissionsFinding extends FindingBase {
  type: "missing-permissions";
  /** Id of the track the liquidator address belongs to, as in `report.tracks` */
  trackId: string;
  /** Liquidator address that is configured with `emergency: true` */
  liquidator: Address;
  /** Addresses of the credit managers where it has no emergency liquidator permission */
  creditManagers: Address[];
}

/**
 * A credit manager's liquidation discount is below the liquidation threshold of its underlying.
 * One finding per credit manager
 */
export interface LiquidationDiscountFinding extends FindingBase {
  type: "liquidation-discount";
  /** Address of the credit manager */
  creditManager: Address;
  /** In basis points */
  liquidationDiscount: number;
  /** Liquidation threshold of the underlying, in basis points */
  underlyingLT: number;
}

export type Finding =
  | FailedAccountFinding
  | UnverifiedAccountFinding
  | TrackFailedFinding
  | WhitelistUnavailableFinding
  | MarketChecksFailedFinding
  | MissingPermissionsFinding
  | LiquidationDiscountFinding;

/**
 * Everything that was found about the tracks of one role.
 * One entry is one Telegram message
 */
export interface RoleFindings {
  role: TrackRole;
  /**
   * Empty when nothing is wrong
   */
  findings: Finding[];
}
