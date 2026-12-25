import {
  type ExecutionReport,
  type Failure,
  type Finding,
  formatOptimisticRecord,
  type OptimisticRecord,
  type OptimisticResult,
  type OptimisticResultBase,
} from "@gearbox-protocol/liquidator-v2-config";
import { md } from "@vlad-yakovlev/telegram-md";
import { describe, expect, it } from "vitest";

import { generateStats } from "../notifier/generateStats";
import { parseTrackFile } from "../parseTrackFile";
import {
  debtAccounts,
  executionReport,
  mustFind,
  optimisticResult,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { roleExemptions } from "./exemptions";
import { getAccountAlertStatus } from "./getAccountAlertStatus";
import { getAccountTracks } from "./getAccountTracks";
import { getSummary } from "./getSummary";

const SDK = loadFixtureSdk();
const STATE = loadFixtureState();
const MEASURED = debtAccounts(STATE)[0];
const INCOMPLETE = mustFind(
  debtAccounts(STATE),
  a =>
    a.creditManager === MEASURED.creditManager &&
    a.creditAccount !== MEASURED.creditAccount,
);

const MEASUREMENTS = [
  "hfAfter",
  "balancesAfter",
  "liquidatorPremium",
  "gasCost",
] as const;

/**
 * Every measurement of a complete result. The premium is a real zero
 */
const ALL_MEASURED: Partial<OptimisticResultBase<bigint>> = {
  hfAfter: 0n,
  balancesAfter: {},
  liquidatorPremium: 0n,
  gasCost: 21000n,
};

interface MeasurementCase {
  name: string;
  /** What the liquidator measured before the read that failed */
  measured: Partial<OptimisticResultBase<bigint>>;
  measurementFailure: Failure;
}

const CASES: MeasurementCase[] = [
  {
    name: "reading the credit account failed",
    measured: {},
    measurementFailure: {
      message:
        "Liquidation succeeded, but measuring the liquidation failed: RPC request timed out",
    },
  },
  {
    name: "reading final balances failed",
    measured: { hfAfter: 0n, balancesAfter: {} },
    measurementFailure: {
      message:
        "Liquidation succeeded, but measuring the liquidation failed: RPC request timed out",
    },
  },
  {
    name: "measuring received assets failed",
    measured: ALL_MEASURED,
    measurementFailure: {
      message:
        "Liquidation succeeded, but measuring the liquidation failed: RPC request timed out",
    },
  },
];

/**
 * Report of one service track that liquidated both accounts, read back from its NDJSON file
 * @param incomplete what the result of {@link INCOMPLETE} says about the measurements
 */
function reportOf(
  incomplete: Partial<OptimisticResultBase<bigint>>,
): ExecutionReport {
  const records: OptimisticRecord<bigint>[] = [
    {
      type: "start",
      startBlock: 1n,
      queued: [MEASURED.creditAccount, INCOMPLETE.creditAccount],
      notApplicable: [],
    },
    {
      type: "result",
      result: optimisticResult(MEASURED, "full", undefined, ALL_MEASURED),
    },
    {
      type: "result",
      result: optimisticResult(INCOMPLETE, "full", undefined, {
        gasUsed: 1_000_000n,
        ...incomplete,
      }),
    },
    { type: "end" },
  ];
  const parsed = parseTrackFile(
    records.map(r => `${formatOptimisticRecord(r)}\n`).join(""),
  );
  return executionReport(STATE, {
    tracks: [
      trackReport("full", {
        queued: parsed.queued,
        notApplicable: parsed.notApplicable,
      }),
    ],
    results: parsed.results,
  });
}

function resultOf(report: ExecutionReport, ca = INCOMPLETE): OptimisticResult {
  return mustFind(report.results, r => r.account === ca.creditAccount);
}

/**
 * Account findings of the service role, decided as `ExecutionAnalyzer.checkRole` decides them
 */
function accountFindings(report: ExecutionReport): Finding[] {
  const exemptions = roleExemptions(report, "service");
  return getAccountTracks(report).flatMap((account): Finding[] => {
    const status = getAccountAlertStatus(account, exemptions);
    if (status === "ok") {
      return [];
    }
    return [
      {
        type: status === "failed" ? "failed-account" : "unverified-account",
        severe: true,
        account: account.account,
        creditManager: account.creditManager,
        failures: [],
      },
    ];
  });
}

describe("successful liquidation that could not be measured", () => {
  describe.each(CASES)("$name", c => {
    const report = reportOf({
      ...c.measured,
      measurementFailure: c.measurementFailure,
    });

    it("keeps the measurement failure and gas used through NDJSON, without a failure", () => {
      const result = resultOf(report);
      expect(result.failure).toBeUndefined();
      expect(result.measurementFailure).toEqual(c.measurementFailure);
      expect(result.gasUsed).toBe(1_000_000n);
    });

    it("keeps what was measured and leaves the rest absent, unlike a real zero", () => {
      const result = resultOf(report);
      for (const key of MEASUREMENTS) {
        expect(key in result, key).toBe(key in c.measured);
        expect(result[key], key).toEqual(c.measured[key]);
      }
      expect(resultOf(report, MEASURED).liquidatorPremium).toBe(0n);
    });

    it("is a success of the account on the track", () => {
      const tracks = getAccountTracks(report).find(
        a => a.account === INCOMPLETE.creditAccount,
      );
      expect(tracks?.tracks.map(t => t.status)).toEqual(["success"]);
    });

    it("has the findings and summary of a fully measured liquidation", () => {
      const findings = accountFindings(report);
      expect(
        findings.filter(
          f => "account" in f && f.account === INCOMPLETE.creditAccount,
        ),
      ).toEqual([]);

      const baseline = reportOf(ALL_MEASURED);
      const baselineFindings = accountFindings(baseline);
      expect(findings).toEqual(baselineFindings);
      expect(
        getSummary({ ...report, findings: [{ role: "service", findings }] }),
      ).toEqual(
        getSummary({
          ...baseline,
          findings: [{ role: "service", findings: baselineFindings }],
        }),
      );
    });

    it("counts as liquidated in the stats", () => {
      const cm = SDK.marketRegister.findCreditManager(INCOMPLETE.creditManager);
      const line = mustFind(
        generateStats(SDK, report).map(l =>
          md.build(l).replace(/\\(.)/g, "$1"),
        ),
        l => l.includes(cm.name),
      );
      expect(line).toMatch(/full\*: 2\//);
    });
  });
});
