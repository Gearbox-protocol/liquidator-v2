import type {
  ExecutionReport,
  Finding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Address } from "viem";

export interface ICheck {
  name: string;
  check: (report: ExecutionReport) => Promise<Finding[]>;
}

/**
 * LiquidatorInstance contains information about different liqudation service instances
 */
export interface LiquidatorInstance {
  /**
   * Configuration id, e.g. "partial" or "deleverage"
   */
  id: string;
  /**
   * Human-readable for this id
   */
  name: string;
  /**
   * Address of EOA that this instance uses to perform liquidations
   */
  address: Address;
}
