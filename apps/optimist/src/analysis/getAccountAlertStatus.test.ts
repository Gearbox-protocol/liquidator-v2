import type {
  ExecutionReport,
  OptimisticResult,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  marketCheck,
  mustFind,
  optimisticResult,
  REVERTED,
  SKIPPED,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureState } from "../test-utils/sdkFixture";
import { roleExemptions } from "./exemptions";
import {
  type AccountAlertStatus,
  getAccountAlertStatus,
} from "./getAccountAlertStatus";
import { getAccountTracks } from "./getAccountTracks";

const STATE = loadFixtureState();
const [ACCOUNT, FILLER] = debtAccounts(STATE);

/**
 * What a track has for the account under test: a result, the account in its `notApplicable` list,
 * or nothing at all
 */
type TrackCell = "success" | "skipped" | "failed" | "not-applicable" | "none";

type TrackName = "full" | "partial" | "rwa";

interface AlertStatusCase {
  name: string;
  full: TrackCell;
  partial: TrackCell;
  /** A third service track. The report has only Full and Partial when it is absent */
  rwa?: TrackCell;
  /** Track that did not run to the end (`finished: false`) */
  killed?: "full" | "partial" | "rwa" | "both";
  /** The whitelist endpoint was down (`whitelistFailure` is set) */
  whitelistDown?: boolean;
  /** Market check result for the account */
  marketCheck?: "blocked" | "threw";
  expected: AccountAlertStatus;
}

const CASES: AlertStatusCase[] = [
  // Full liquidated the account, so Partial failing on it does not matter.
  // A liquidator that stops working behind a working one stays masked; that is a later item
  {
    name: "one success is enough",
    full: "success",
    partial: "failed",
    expected: "ok",
  },

  // No track liquidated the account and Full's attempt reverted.
  // Reported as before; what changes is that the alert names the liquidator and the revert
  {
    name: "failed and skipped",
    full: "failed",
    partial: "skipped",
    expected: "failed",
  },

  // Both tracks reached the account and chose not to attempt it.
  // Nothing went wrong, so it is not reported, as today
  {
    name: "skipped on both",
    full: "skipped",
    partial: "skipped",
    expected: "ok",
  },

  // Full ran to the end and never saw the account, Partial skipped it.
  // The alert shows "Full: not discovered". This used to be silent
  {
    name: "missing and skipped",
    full: "none",
    partial: "skipped",
    expected: "failed",
  },

  // Both tracks ran to the end and neither reported the account.
  // The alert shows "not discovered" for both. Such an account used to be invisible
  {
    name: "missing on both",
    full: "none",
    partial: "none",
    expected: "failed",
  },

  // Full failed on the account, but Partial was killed before it reached it,
  // so nobody knows whether Partial would have liquidated it. Used to be a severe alert
  {
    name: "failed, other track killed",
    full: "failed",
    partial: "none",
    killed: "partial",
    expected: "unverified",
  },

  // Partial skipped the account and Full was killed before it reached it.
  // Full might have liquidated it, so a skip on the surviving track is not enough to call it ok
  {
    name: "skipped, other track killed",
    full: "none",
    partial: "skipped",
    killed: "full",
    expected: "unverified",
  },

  // Partial was killed later in the run, after it had already liquidated this account.
  // A result written before the track died still counts
  {
    name: "success before the track was killed",
    full: "failed",
    partial: "success",
    killed: "partial",
    expected: "ok",
  },

  // Neither track wrote anything before it died, so nothing is known about the account.
  // This run used to be reported as successful
  {
    name: "both tracks killed",
    full: "none",
    partial: "none",
    killed: "both",
    expected: "unverified",
  },

  // Both tracks failed on the account while the whitelist endpoint was down.
  // The account may be whitelisted, so it cannot be called a real failure
  {
    name: "failed, whitelist down",
    full: "failed",
    partial: "failed",
    whitelistDown: true,
    expected: "unverified",
  },

  // Both tracks skipped the account while the whitelist endpoint was down.
  // It would not have been reported anyway, so the outage changes nothing
  {
    name: "skipped, whitelist down",
    full: "skipped",
    partial: "skipped",
    whitelistDown: true,
    expected: "ok",
  },

  // Both tracks failed and the market check found the account impossible to liquidate
  // under current market conditions, which exempts it
  {
    name: "failed, market-blocked",
    full: "failed",
    partial: "failed",
    marketCheck: "blocked",
    expected: "ok",
  },

  // Both tracks failed and the market check threw for this account,
  // so nobody knows whether the market would have exempted it
  {
    name: "failed, market check threw",
    full: "failed",
    partial: "failed",
    marketCheck: "threw",
    expected: "unverified",
  },

  // Full and Partial skipped an ordinary account, and the RWA track has no strategy for it.
  // The RWA track could never have liquidated it, so it must not turn two skips into a failure
  {
    name: "inapplicable track changes nothing",
    full: "skipped",
    partial: "skipped",
    rwa: "not-applicable",
    expected: "ok",
  },

  // Full and Partial failed, and the RWA track died after it had listed the account as not applicable.
  // Its death says nothing about this account, so the failure stays a failure
  {
    name: "killed inapplicable track changes nothing",
    full: "failed",
    partial: "failed",
    rwa: "not-applicable",
    killed: "rwa",
    expected: "failed",
  },

  // The RWA track died before it wrote its start record, so nobody knows whether it had
  // a strategy for the account. It might have liquidated it
  {
    name: "track killed before its start record",
    full: "failed",
    partial: "failed",
    rwa: "none",
    killed: "rwa",
    expected: "unverified",
  },

  // Neither track has a strategy for the account. Nobody covers it,
  // and that is reported even though no attempt failed
  {
    name: "no applicable track",
    full: "not-applicable",
    partial: "not-applicable",
    expected: "failed",
  },
];

interface TrackFixture {
  track: TrackReport;
  results: OptimisticResult[];
}

const CELL_ERRORS = {
  success: undefined,
  skipped: SKIPPED,
  failed: REVERTED,
} as const;

/**
 * One track as the case describes it. A track that was not killed has the filler account
 * queued and liquidated, so that its start record is never empty
 */
function trackOf(
  name: TrackName,
  cell: TrackCell,
  killed: boolean,
): TrackFixture {
  const queued: Address[] = [];
  const notApplicable: Address[] = [];
  const results: OptimisticResult[] = [];
  if (cell === "success" || cell === "skipped" || cell === "failed") {
    queued.push(ACCOUNT.creditAccount);
    results.push(optimisticResult(ACCOUNT, name, CELL_ERRORS[cell]));
  } else if (cell === "not-applicable") {
    notApplicable.push(ACCOUNT.creditAccount);
  }
  if (!killed) {
    queued.push(FILLER.creditAccount);
    results.push(optimisticResult(FILLER, name));
  }
  const hasStartRecord = !killed || cell !== "none";
  const track = trackReport(name, {
    finished: !killed,
    queued: hasStartRecord ? queued : undefined,
    notApplicable: hasStartRecord ? notApplicable : undefined,
  });
  return { track, results };
}

function isKilled(c: AlertStatusCase, name: TrackName): boolean {
  return (
    c.killed === name ||
    (c.killed === "both" && (name === "full" || name === "partial"))
  );
}

function reportOf(c: AlertStatusCase): ExecutionReport {
  const cells: [TrackName, TrackCell][] = [
    ["full", c.full],
    ["partial", c.partial],
  ];
  if (c.rwa) {
    cells.push(["rwa", c.rwa]);
  }
  const tracks = cells.map(([name, cell]) =>
    trackOf(name, cell, isKilled(c, name)),
  );
  return executionReport(STATE, {
    tracks: tracks.map(t => t.track),
    results: tracks.flatMap(t => t.results),
    whitelistFailure: c.whitelistDown
      ? { message: "Request failed with status code 503" }
      : undefined,
    marketChecks: c.marketCheck
      ? [marketCheck(ACCOUNT.creditAccount, c.marketCheck)]
      : [],
  });
}

function alertStatusOf(
  report: ExecutionReport,
  account: CreditAccountData,
  role: "service" | "manual" = "service",
): AccountAlertStatus {
  const tracks = getAccountTracks(report).find(
    a => a.account === account.creditAccount,
  );
  if (!tracks) {
    throw new Error(`no account tracks for ${account.creditAccount}`);
  }
  return getAccountAlertStatus(tracks, roleExemptions(report, role));
}

describe("getAccountAlertStatus", () => {
  it.each(CASES)("$name", c => {
    expect(alertStatusOf(reportOf(c), ACCOUNT)).toBe(c.expected);
  });

  it("a market check that throws leaves a failed account of another credit manager failed", () => {
    const other = mustFind(
      debtAccounts(STATE),
      a => a.creditManager !== ACCOUNT.creditManager,
    );
    const report = executionReport(STATE, {
      tracks: [
        trackReport("full", {
          queued: [ACCOUNT.creditAccount, other.creditAccount],
          notApplicable: [],
        }),
      ],
      results: [
        optimisticResult(ACCOUNT, "full", REVERTED),
        optimisticResult(other, "full", REVERTED),
      ],
      marketChecks: [marketCheck(ACCOUNT.creditAccount, "threw")],
    });
    expect(alertStatusOf(report, ACCOUNT)).toBe("unverified");
    expect(alertStatusOf(report, other)).toBe("failed");
  });

  it("the manual role ignores the whitelist and market checks", () => {
    const report = executionReport(STATE, {
      tracks: [
        trackReport("wallet", {
          role: "manual",
          queued: [ACCOUNT.creditAccount],
          notApplicable: [],
        }),
      ],
      results: [optimisticResult(ACCOUNT, "wallet", REVERTED)],
      whitelist: [{ address: ACCOUNT.creditAccount, reason: "test" }],
      marketChecks: [marketCheck(ACCOUNT.creditAccount, "blocked")],
    });
    expect(alertStatusOf(report, ACCOUNT, "service")).toBe("ok");
    expect(alertStatusOf(report, ACCOUNT, "manual")).toBe("failed");
  });
});
