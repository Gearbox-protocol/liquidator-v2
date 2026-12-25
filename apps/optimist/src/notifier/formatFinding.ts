import {
  type FailedAccountFinding,
  type Finding,
  formatFailureReason,
  type LiquidationDiscountFinding,
  type MarketChecksFailedFinding,
  type MissingPermissionsFinding,
  type TrackFailedFinding,
  type TrackFailure,
  type TrackReport,
  type UnverifiedAccountFinding,
  type WhitelistUnavailableFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { TokenAmount } from "@gearbox-protocol/sdk/model";
import { shortAddress } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { type Address, formatUnits } from "viem";

import type { TypedSDK } from "../types";
import { type AccountDetails, getAccountDetails } from "./getAccountDetails";

const MAX_COLLATERALS = 2;
/** Failures are in the order of tracks in the config, which is their priority */
const MAX_FAILURES = 2;

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});

/**
 * @param sdk SDK attached at the fork block: credit manager and token names, account amounts
 * @param tracks `report.tracks`: the name of a track by its id
 */
export function formatFinding(
  finding: Finding,
  sdk: TypedSDK,
  tracks: TrackReport[],
): Markdown {
  switch (finding.type) {
    case "failed-account":
    case "unverified-account":
      return formatAccountFinding(finding, sdk, tracks);
    case "track-failed":
      return formatTrackFailedFinding(finding, tracks);
    case "whitelist-unavailable":
      return formatWhitelistUnavailableFinding(finding);
    case "market-checks-failed":
      return formatMarketChecksFailedFinding(finding);
    case "missing-permissions":
      return formatMissingPermissionsFinding(finding, sdk, tracks);
    case "liquidation-discount":
      return formatLiquidationDiscountFinding(finding, sdk);
  }
}

function formatAccountFinding(
  finding: FailedAccountFinding | UnverifiedAccountFinding,
  sdk: TypedSDK,
  tracks: TrackReport[],
): Markdown {
  return formatAccountRow(
    finding,
    getAccountDetails(sdk, finding.account),
    tracks,
  );
}

/**
 * Account row of a message. Only formats: everything it shows is in its arguments.
 * Shows the first `MAX_FAILURES` failures, the report has all of them
 * @param details undefined for an account the SDK does not have
 */
export function formatAccountRow(
  finding: FailedAccountFinding | UnverifiedAccountFinding,
  details: AccountDetails | undefined,
  tracks: TrackReport[],
): Markdown {
  const failures = finding.failures
    .slice(0, MAX_FAILURES)
    .map(f => formatTrackFailure(f, tracks));
  if (!details) {
    return md.join([md.inlineCode(finding.account), ...failures], "\n");
  }
  const { positionUrl, curatorName, creditManagerName, debt } = details;
  const title = md`${md.link(shortAddress(finding.account), positionUrl)} · ${[curatorName, creditManagerName].filter(Boolean).join(" ")}`;
  const hf = Number(formatUnits(details.healthFactor, 18)).toFixed(2);
  const state = [`HF ${hf}`];
  if (finding.annotation) {
    state.push(finding.annotation);
  }
  const debtText = formatValue(debt.valueUsd, formatTokenAmount(debt));
  const totalText = formatValue(
    details.totalValueUsd,
    formatCollaterals(details.collaterals),
  );
  const lines: Markdown[] = [
    title,
    md`${state.join(" · ")}`,
    md`Debt: ${debtText}, Total Value: ${totalText}`,
  ];
  return md.join([...lines, ...failures], "\n");
}

/**
 * `310 wstETH, 52K USDC + 2 more`, the largest collaterals first. Empty when there are none
 */
function formatCollaterals(collaterals: TokenAmount[]): string {
  const shown = collaterals.slice(0, MAX_COLLATERALS).map(formatTokenAmount);
  const more = collaterals.length - shown.length;
  const list = shown.join(", ");
  return more > 0 ? `${list} + ${more} more` : list;
}

function formatTrackFailedFinding(
  finding: TrackFailedFinding,
  tracks: TrackReport[],
): Markdown {
  return md`${trackName(finding.trackId, tracks)}: ${finding.reason}`;
}

function formatWhitelistUnavailableFinding(
  finding: WhitelistUnavailableFinding,
): Markdown {
  return md`Whitelist unavailable: ${finding.failure.message}`;
}

function formatMarketChecksFailedFinding(
  finding: MarketChecksFailedFinding,
): Markdown {
  return md`Market checks failed for ${finding.accounts} accounts: ${finding.checks.join(", ")}`;
}

function formatMissingPermissionsFinding(
  finding: MissingPermissionsFinding,
  sdk: TypedSDK,
  tracks: TrackReport[],
): Markdown {
  const cms = finding.creditManagers.map(cm => creditManagerLabel(sdk, cm));
  return md`Liquidator ${md.bold(finding.liquidator)} of ${trackName(finding.trackId, tracks)} has no emergency permissions on ${cms.join(", ")}`;
}

function formatLiquidationDiscountFinding(
  finding: LiquidationDiscountFinding,
  sdk: TypedSDK,
): Markdown {
  const { liquidationDiscount, underlyingLT, creditManager } = finding;
  return md`Liquidation discount (${liquidationDiscount}) is less than underlying threshold (${underlyingLT}) credit manager ${creditManagerLabel(sdk, creditManager)} (${md.inlineCode(creditManager)})`;
}

function formatTrackFailure(
  failure: TrackFailure,
  tracks: TrackReport[],
): Markdown {
  const reason = formatFailureReason(failure);
  if (failure.trackId === undefined) {
    return md`${reason}`;
  }
  return md`${trackName(failure.trackId, tracks)}: ${reason}`;
}

/**
 * `1.2M USDC`, without the dollar value
 */
export function formatTokenAmount(amount: TokenAmount): string {
  const value = Number(formatUnits(amount.value, amount.token.decimals));
  return `${compact.format(value)} ${amount.token.symbol}`;
}

/**
 * `$1.2M (1.2M USDC)`: the dollar value, then what it is made of in brackets.
 * Either part alone when the other is missing
 * @param valueUsd null when there is no price
 * @param breakdown token amounts, may be empty
 */
export function formatValue(
  valueUsd: number | null,
  breakdown: string,
): string {
  if (valueUsd === null) {
    return breakdown;
  }
  const usd = formatUsd(valueUsd);
  return breakdown ? `${usd} (${breakdown})` : usd;
}

/**
 * `$1.2M`. Less than a cent is `$0`
 */
export function formatUsd(value: number): string {
  return Math.abs(value) < 0.01 ? "$0" : `$${compact.format(value)}`;
}

/**
 * `1 account`, `3 accounts`
 */
export function countNoun(n: number, noun: string): string {
  return `${n} ${n === 1 ? noun : `${noun}s`}`;
}

/**
 * Display name of the liquidation mode, e.g. `Partial`. The id is internal, so it is not shown
 * when the report has no such track
 */
function trackName(trackId: string, tracks: TrackReport[]): string {
  return tracks.find(t => t.id === trackId)?.name ?? "Unknown liquidation mode";
}

/**
 * Curator name followed by the credit manager name, e.g. `Chaos Labs Trade USDC Tier 1`.
 * The credit manager name alone when the curator has no name, and the address
 * when the SDK does not know the credit manager
 */
function creditManagerLabel(sdk: TypedSDK, creditManager: Address): string {
  try {
    const market = sdk.marketRegister.findByCreditManager(creditManager);
    const suite = sdk.marketRegister.findCreditManager(creditManager);
    return [market.curator.name, suite.name].filter(Boolean).join(" ");
  } catch {
    return creditManager;
  }
}
