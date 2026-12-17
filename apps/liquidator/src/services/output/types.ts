import type { OptimisticRecord } from "@gearbox-protocol/liquidator-v2-config";

export interface IOptimisticOutputWriter {
  /**
   * Appends one record as one line
   */
  append: (record: OptimisticRecord<bigint>) => Promise<void>;
}
