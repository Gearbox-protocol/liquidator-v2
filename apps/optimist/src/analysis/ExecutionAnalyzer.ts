import {
  type ExecutionReport,
  type Finding,
  filterReportByRole,
  type TrackFailedFinding,
  type TrackRole,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Logger as ILogger } from "pino";
import DI from "../di";
import { Logger } from "../log/logger";
import type { TypedSDK } from "../types";
import { CheckLiquidationDiscount } from "./CheckLiquidationDiscount";
import { CheckPermissions } from "./CheckPermissions";
import { roleExemptions } from "./exemptions";
import { getAccountAlertStatus } from "./getAccountAlertStatus";
import { getAccountFindingsBase } from "./getAccountFindingsBase";
import { type AccountTracks, getAccountTracks } from "./getAccountTracks";
import { trackFailure } from "./trackFailure";
import type { ICheck } from "./types";

export class ExecutionAnalyzer {
  @Logger("ExecutionAnalyzer")
  public readonly logger!: ILogger;

  @DI.Inject(DI.SDK)
  public readonly sdk!: TypedSDK;

  /**
   * Findings that do not depend on a role: runs the two execution checks
   */
  public async checkExecution(report: ExecutionReport): Promise<Finding[]> {
    const checks: ICheck[] = [
      new CheckPermissions(),
      new CheckLiquidationDiscount(),
    ];
    const findings: Finding[] = [];
    for (const check of checks) {
      this.logger.info(`Running ${check.name}`);
      try {
        const found = await check.check(report);
        this.logger.info(`${check.name} found ${found.length} problems`);
        findings.push(...found);
      } catch (e) {
        this.logger.error(`${check.name} throwed: ${e}`);
      }
    }
    return findings;
  }

  /**
   * Findings about the tracks of one role
   * @param report full report, all roles
   */
  public checkRole(report: ExecutionReport, role: TrackRole): Finding[] {
    const severe = role === "service";
    const roleReport = filterReportByRole(report, role);
    const exemptions = roleExemptions(report, role);

    const accountFindings: Finding[] = [];
    const unverified: AccountTracks[] = [];
    for (const account of getAccountTracks(roleReport)) {
      const status = getAccountAlertStatus(account, exemptions);
      if (status === "ok") {
        continue;
      }
      if (status === "unverified") {
        unverified.push(account);
      }
      accountFindings.push({
        type: status === "failed" ? "failed-account" : "unverified-account",
        severe,
        ...getAccountFindingsBase(this.sdk, account),
      });
    }

    const trackFindings = roleReport.tracks.flatMap(
      (track): TrackFailedFinding[] => {
        const reason = trackFailure(roleReport, track);
        return reason
          ? [{ type: "track-failed", severe, trackId: track.id, reason }]
          : [];
      },
    );

    // An exemption that could not be consulted only matters for the accounts it left unverified
    const exemptionFindings = exemptions.flatMap(e =>
      e.unavailable && unverified.some(a => e.check(a) === "unknown")
        ? [e.unavailable(severe)]
        : [],
    );

    this.logger.info(
      `${role} role: ${accountFindings.length} account findings, ${unverified.length} of them unverified, ${trackFindings.length} failed liquidators`,
    );
    return [...accountFindings, ...trackFindings, ...exemptionFindings];
  }
}
