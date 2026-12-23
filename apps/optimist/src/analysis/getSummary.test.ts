import type { IOptimistExecutionSummary } from "@gearbox-protocol/cli-utils";
import type {
  ExecutionReport,
  Finding,
  RoleFindings,
} from "@gearbox-protocol/liquidator-v2-config";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  stateAccounts,
} from "../test-utils/reportFixtures";
import { loadFixtureState } from "../test-utils/sdkFixture";
import { version } from "../version";
import { getSummary } from "./getSummary";

const STATE = loadFixtureState();
const [FIRST, SECOND, THIRD] = debtAccounts(STATE);
const DISCOVERED = stateAccounts(STATE).length;

function accountFinding(
  type: "failed-account" | "unverified-account",
  index: number,
): Finding {
  const ca = [FIRST, SECOND, THIRD][index];
  return {
    type,
    severe: true,
    account: ca.creditAccount,
    creditManager: ca.creditManager,
    failures: [],
  };
}

function reportWith(
  findings: RoleFindings[],
  fields: Partial<ExecutionReport> = {},
): ExecutionReport {
  return executionReport(STATE, { findings, ...fields });
}

function expected(
  fields: Partial<IOptimistExecutionSummary>,
): IOptimistExecutionSummary {
  return {
    version,
    startedAt: new Date(0).toISOString(),
    executionId: "test",
    network: STATE.network,
    status: "healthy",
    discovered: DISCOVERED,
    failed: 0,
    unverified: 0,
    ...fields,
  };
}

describe("getSummary", () => {
  it("is alert with the failure message and zero counts when the run crashed", () => {
    const summary = getSummary(
      reportWith(
        [{ role: "service", findings: [accountFinding("failed-account", 0)] }],
        { failure: { message: "boom" } },
      ),
    );
    expect(summary).toEqual(
      expected({ status: "alert", discovered: 0, error: "boom" }),
    );
  });

  it("is alert when some accounts failed", () => {
    const summary = getSummary(
      reportWith([
        {
          role: "service",
          findings: [
            accountFinding("failed-account", 0),
            accountFinding("failed-account", 1),
            {
              type: "track-failed",
              severe: true,
              trackId: "full",
              reason: "x",
            },
          ],
        },
      ]),
    );
    expect(summary).toEqual(expected({ status: "alert", failed: 2 }));
  });

  it("is warning when some accounts are unverified", () => {
    const summary = getSummary(
      reportWith([
        {
          role: "service",
          findings: [
            accountFinding("unverified-account", 0),
            accountFinding("unverified-account", 1),
          ],
        },
      ]),
    );
    expect(summary).toEqual(expected({ status: "warning", unverified: 2 }));
  });

  it("is alert with both counts when some accounts failed and some are unverified", () => {
    const summary = getSummary(
      reportWith([
        {
          role: "service",
          findings: [
            accountFinding("failed-account", 0),
            accountFinding("unverified-account", 1),
            accountFinding("unverified-account", 2),
          ],
        },
      ]),
    );
    expect(summary).toEqual(
      expected({ status: "alert", failed: 1, unverified: 2 }),
    );
  });

  it("is healthy without an error when there are no account findings", () => {
    const summary = getSummary(reportWith([{ role: "service", findings: [] }]));
    expect(summary).toStrictEqual(expected({}));
  });

  it("counts only the service entry", () => {
    const summary = getSummary(
      reportWith([
        { role: "service", findings: [] },
        {
          role: "manual",
          findings: [
            accountFinding("failed-account", 0),
            accountFinding("unverified-account", 1),
          ],
        },
      ]),
    );
    expect(summary).toEqual(expected({}));
  });
});
