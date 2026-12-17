import type {
  FailedAccountFinding,
  Finding,
  TrackReport,
  UnverifiedAccountFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import { Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { TypedSDK } from "../types";
import type { FitRow } from "../utils";
import { formatAccountRow, formatFinding } from "./formatFinding";
import { type AccountDetails, getAccountDetails } from "./getAccountDetails";

export interface AccountRow extends FitRow {
  details?: AccountDetails;
  /** Debt in dollars, zero when unknown */
  debtUsd: number;
}

export interface MessageRows {
  severe: boolean;
  failed: AccountRow[];
  runHealth: FitRow[];
  other: FitRow[];
  unverified: AccountRow[];
}

export function buildMessageRows(
  sdk: TypedSDK,
  findings: Finding[],
  tracks: TrackReport[],
): MessageRows {
  const rows: MessageRows = {
    severe: false,
    failed: [],
    runHealth: [],
    other: [],
    unverified: [],
  };
  for (const finding of findings) {
    rows.severe ||= finding.severe;
    const { type } = finding;
    switch (type) {
      case "failed-account":
        rows.failed.push(accountRow(sdk, finding, tracks));
        break;
      case "unverified-account":
        rows.unverified.push(accountRow(sdk, finding, tracks));
        break;
      case "track-failed":
      case "whitelist-unavailable":
      case "market-checks-failed":
        rows.runHealth.push(bullet(formatFinding(finding, sdk, tracks)));
        break;
      case "missing-permissions":
      case "liquidation-discount": {
        const text = formatFinding(finding, sdk, tracks);
        rows.other.push({
          md: finding.severe ? md`❌ ${text}` : md`⚠️ ${text}`,
        });
        break;
      }
      default:
        throw new Error(`Unknown finding type: ${type satisfies never}`);
    }
  }
  rows.failed.sort(largestDebtFirst);
  rows.unverified.sort(largestDebtFirst);
  return rows;
}

function accountRow(
  sdk: TypedSDK,
  finding: FailedAccountFinding | UnverifiedAccountFinding,
  tracks: TrackReport[],
): AccountRow {
  const details = getAccountDetails(sdk, finding.account);
  return {
    ...bullet(formatAccountRow(finding, details, tracks)),
    details,
    debtUsd: details?.debt.valueUsd ?? 0,
  };
}

function largestDebtFirst(a: AccountRow, b: AccountRow): number {
  return b.debtUsd - a.debtUsd;
}

export function bullet(item: Markdown): FitRow {
  const indented = item.toString().replaceAll("\n", "\n  ");
  return { md: new Markdown(`• ${indented}`, true) };
}
