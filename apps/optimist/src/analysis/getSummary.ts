import type {
  HealthStatusCode,
  IOptimistExecutionSummary,
} from "@gearbox-protocol/cli-utils";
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
  if (report.failure) {
    return {
      ...base,
      status: "alert",
      discovered: 0,
      failed: 0,
      unverified: 0,
      error: report.failure.message,
    };
  }

  const findings =
    report.findings.find(f => f.role === "service")?.findings ?? [];
  const failed = findings.filter(f => f.type === "failed-account").length;
  const unverified = findings.filter(
    f => f.type === "unverified-account",
  ).length;
  const state = report.sdkState.plugins.accounts;
  const discovered = state.loaded ? state.accounts.length : 0;
  let status: HealthStatusCode = "healthy";
  if (failed > 0) {
    status = "alert";
  } else if (unverified > 0) {
    status = "warning";
  }
  return { ...base, status, discovered, failed, unverified };
}
