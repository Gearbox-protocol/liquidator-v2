import type {
  ExecutionReport,
  LiquidationDiscountFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import { AbstractInstanceCheck } from "./AbstractInstanceCheck";
import type { ICheck } from "./types";

/**
 * Checks if every credit manager has a liquidation discount greater than or equal to the underlying liquidation threshold
 *
 */
export class CheckLiquidationDiscount
  extends AbstractInstanceCheck
  implements ICheck
{
  public readonly name = "liquidation-discount";

  async check(_report: ExecutionReport): Promise<LiquidationDiscountFinding[]> {
    const findings: LiquidationDiscountFinding[] = [];
    for (const cm of this.sdk.marketRegister.creditManagers) {
      const {
        liquidationDiscount,
        underlying,
        liquidationThresholds,
        address,
      } = cm.creditManager;
      const underlyingLT = liquidationThresholds.mustGet(underlying);
      if (liquidationDiscount < underlyingLT) {
        findings.push({
          type: "liquidation-discount",
          severe: true,
          creditManager: address,
          liquidationDiscount,
          underlyingLT,
        });
      }
    }
    return findings;
  }
}
