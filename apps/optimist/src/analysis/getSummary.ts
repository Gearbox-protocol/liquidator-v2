import type { IOptimistExecutionSummary } from "@gearbox-protocol/cli-utils";
import type { ExecutionReport } from "@gearbox-protocol/liquidator-v2-config";
import { version } from "../version";

/**
 * Counts the findings of the `service` entry of `report.findings`
 */
export function getSummary(report: ExecutionReport): IOptimistExecutionSummary {
  const base = {
    version,
    startedAt: report.start.toISOString(),
    executionId: report.id,
    network: report.sdkState.network,
  };
  if (report.error) {
    return { ...base, status: "failed" };
  }

  const findings =
    report.findings.find(f => f.role === "service")?.findings ?? [];
  const failed = findings.filter(f => f.type === "failed-account").length;
  const unverified = findings.filter(
    f => f.type === "unverified-account",
  ).length;
  const state = report.sdkState.plugins.accounts;
  const discovered = state.loaded ? state.accounts.length : 0;
  if (unverified > 0) {
    return { ...base, status: "inconclusive", discovered, failed, unverified };
  }
  return { ...base, status: "success", discovered, failed };
}
