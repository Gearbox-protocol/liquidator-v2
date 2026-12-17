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

describe("getSummary", () => {
  it("is failed when the report has an error", () => {
    const summary = getSummary(
      reportWith(
        [{ role: "service", findings: [accountFinding("failed-account", 0)] }],
        { error: "boom" },
      ),
    );
    expect(summary.status).toBe("failed");
    expect(summary).not.toHaveProperty("failed");
  });

  it("is success with the number of failed accounts", () => {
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
    expect(summary).toMatchObject({
      status: "success",
      discovered: DISCOVERED,
      failed: 2,
    });
    expect(summary).not.toHaveProperty("unverified");
  });

  it("is inconclusive when some account is unverified, and carries both counts", () => {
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
    expect(summary).toMatchObject({
      status: "inconclusive",
      discovered: DISCOVERED,
      failed: 1,
      unverified: 2,
    });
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
    expect(summary).toMatchObject({ status: "success", failed: 0 });
  });
});
