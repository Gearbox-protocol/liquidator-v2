import type {
  FailedAccountFinding,
  Finding,
  LiquidationDiscountFinding,
  MarketChecksFailedFinding,
  MissingPermissionsFinding,
  TrackFailedFinding,
  TrackFailure,
  TrackReport,
  UnverifiedAccountFinding,
  WhitelistUnavailableFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { TokenAmount } from "@gearbox-protocol/sdk/model";
import { shortAddress } from "@gearbox-protocol/sdk/onchain";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { type Address, formatUnits } from "viem";

import type { TypedSDK } from "../types";
import { type AccountDetails, getAccountDetails } from "./getAccountDetails";

const MAX_REASON_LENGTH = 80;
const MAX_COLLATERALS = 2;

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
 * Account row of a message. Only formats: everything it shows is in its arguments
 * @param details undefined for an account the SDK does not have
 */
export function formatAccountRow(
  finding: FailedAccountFinding | UnverifiedAccountFinding,
  details: AccountDetails | undefined,
  tracks: TrackReport[],
): Markdown {
  const failures = finding.failures.map(f => formatTrackFailure(f, tracks));
  if (!details) {
    return md.join([md.inlineCode(finding.account), ...failures], "\n");
  }
  const { positionUrl, curatorName, creditManagerName } = details;
  const title = md`${md.link(shortAddress(finding.account), positionUrl)} · ${[curatorName, creditManagerName].filter(Boolean).join(" ")}`;
  const hf = Number(formatUnits(details.healthFactor, 18)).toFixed(2);
  const state = [`HF ${hf}`, `debt ${formatTokenAmount(details.debt)}`];
  if (finding.annotation) {
    state.push(finding.annotation);
  }
  const lines: Markdown[] = [title, md`${state.join(" · ")}`];
  if (details.collaterals.length > 0) {
    const shown = details.collaterals
      .slice(0, MAX_COLLATERALS)
      .map(formatTokenAmount);
    const more = details.collaterals.length - shown.length;
    if (more > 0) {
      shown.push(`+${more} more`);
    }
    lines.push(md`${shown.join(", ")}`);
  }
  return md.join([...lines, ...failures], "\n");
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
  return md`Whitelist unavailable: ${finding.error}`;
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
  const reason = truncate(failure.reason, MAX_REASON_LENGTH);
  if (failure.trackId === undefined) {
    return md`${reason}`;
  }
  return md`${trackName(failure.trackId, tracks)}: ${reason}`;
}

/**
 * `1.2M USDC ($1.2M)`, or `1.2M USDC` when the token has no price
 */
export function formatTokenAmount(amount: TokenAmount): string {
  const value = Number(formatUnits(amount.value, amount.token.decimals));
  const result = `${compact.format(value)} ${amount.token.symbol}`;
  return amount.valueUsd === null
    ? result
    : `${result} (${formatUsd(amount.valueUsd)})`;
}

/**
 * `$1.2M`
 */
export function formatUsd(value: number): string {
  return `$${compact.format(value)}`;
}

export function accountsWord(n: number): string {
  return n === 1 ? "account" : "accounts";
}

/**
 * Name of the track, or its id when the report has no such track
 */
function trackName(trackId: string, tracks: TrackReport[]): string {
  return tracks.find(t => t.id === trackId)?.name ?? trackId;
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

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
