import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OptimisticRecord } from "@gearbox-protocol/liquidator-v2-config";
import { formatOptimisticRecord } from "@gearbox-protocol/liquidator-v2-config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import FileWriter from "./fileWriter.js";

const ACC = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";

const START: OptimisticRecord<bigint> = {
  type: "start",
  startBlock: 21000000n,
  queued: [ACC],
  notApplicable: [],
};

describe("FileWriter", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "file-writer-"));
    path = join(dir, "full.ndjson");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates the file on the start record", async () => {
    await writeFile(path, "left over from a previous run\n", "utf-8");
    await new FileWriter(path).append(START);
    expect(await readFile(path, "utf-8")).toBe(
      `${formatOptimisticRecord(START)}\n`,
    );
  });

  it("appends one line per later record", async () => {
    const writer = new FileWriter(path);
    const end: OptimisticRecord<bigint> = {
      type: "end",
      failure: { message: "a\nb" },
    };
    await writer.append(START);
    await writer.append({ type: "end" });
    await writer.append(end);
    const lines = (await readFile(path, "utf-8")).split("\n");
    expect(lines).toEqual([
      formatOptimisticRecord(START),
      formatOptimisticRecord({ type: "end" }),
      formatOptimisticRecord(end),
      "",
    ]);
  });
});
