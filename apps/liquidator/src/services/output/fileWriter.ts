import { appendFile, writeFile } from "node:fs/promises";

import {
  formatOptimisticRecord,
  type OptimisticRecord,
} from "@gearbox-protocol/liquidator-v2-config";

import type { IOptimisticOutputWriter } from "./types.js";

export default class FileWriter implements IOptimisticOutputWriter {
  readonly #path: string;

  /**
   * @param path path of the NDJSON track file
   */
  constructor(path: string) {
    this.#path = path;
  }

  public async append(record: OptimisticRecord<bigint>): Promise<void> {
    const line = `${formatOptimisticRecord(record)}\n`;
    if (record.type === "start") {
      await writeFile(this.#path, line, "utf-8");
    } else {
      await appendFile(this.#path, line, "utf-8");
    }
  }
}
