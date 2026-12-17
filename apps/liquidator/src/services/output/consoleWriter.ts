import {
  formatOptimisticRecord,
  type OptimisticRecord,
} from "@gearbox-protocol/liquidator-v2-config";

import type { IOptimisticOutputWriter } from "./types.js";

export default class ConsoleWriter implements IOptimisticOutputWriter {
  public async append(record: OptimisticRecord<bigint>): Promise<void> {
    console.info(formatOptimisticRecord(record));
  }
}
