import type { ExecutionReport } from "@gearbox-protocol/liquidator-v2-config";
import type { Address } from "viem";
import type { INotification } from "../notifier";

export interface ICheck {
  name: string;
  check: (report: ExecutionReport) => Promise<INotification | undefined>;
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
