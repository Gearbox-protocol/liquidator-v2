import {
  formatOptimisticRecord,
  type OptimisticRecord,
  type OptimisticResult,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { parseTrackFile } from "./parseTrackFile";

const ACC_1: Address = "0x1111111111111111111111111111111111111111";
const ACC_2: Address = "0x2222222222222222222222222222222222222222";
const ACC_3: Address = "0x3333333333333333333333333333333333333333";
const CM: Address = "0x4444444444444444444444444444444444444444";
const ASSET: Address = "0x5555555555555555555555555555555555555555";

function result(
  account: Address,
  isError: boolean,
  error?: string,
): OptimisticResult<bigint, "partial"> {
  return {
    strategy: "partial",
    trackId: "partial",
    creditManager: CM,
    borrower: ACC_3,
    account,
    gasUsed: 1200345n,
    liquidatorPremium: 10n ** 18n,
    gasCost: 3n,
    isError,
    error,
    balancesBefore: { [ASSET]: 100n },
    balancesAfter: { [ASSET]: 0n },
    hfBefore: 9500n,
    hfAfter: 10100n,
    preview: {
      assetOut: ASSET,
      amountOut: 123456789012345678901234567890n,
      flashLoanAmount: 42n,
      previewedProfit: 7n,
      priceUpdates: [],
      calls: [],
    },
  };
}

const START: OptimisticRecord<bigint> = {
  type: "start",
  startBlock: 21000000n,
  queued: [ACC_1, ACC_2],
  notApplicable: [ACC_3],
};

function file(...records: OptimisticRecord<bigint>[]): string {
  return records.map(r => `${formatOptimisticRecord(r)}\n`).join("");
}

describe("parseTrackFile", () => {
  it("parses a complete file", () => {
    const parsed = parseTrackFile(
      file(
        START,
        { type: "result", result: result(ACC_1, false) },
        { type: "result", result: result(ACC_2, true, "reverted") },
        { type: "end" },
      ),
    );
    expect(parsed.queued).toEqual([ACC_1, ACC_2]);
    expect(parsed.notApplicable).toEqual([ACC_3]);
    expect(parsed.results.map(r => r.account)).toEqual([ACC_1, ACC_2]);
    expect(parsed.finished).toBe(true);
    expect(parsed.liquidatorError).toBeUndefined();
  });

  it("is not finished without an end record", () => {
    const parsed = parseTrackFile(
      file(START, { type: "result", result: result(ACC_1, false) }),
    );
    expect(parsed.results).toHaveLength(1);
    expect(parsed.finished).toBe(false);
    expect(parsed.liquidatorError).toBeUndefined();
  });

  it("is not finished with an end record that has an error", () => {
    const parsed = parseTrackFile(
      file(
        START,
        { type: "result", result: result(ACC_1, false) },
        { type: "end", error: "Error: boom" },
      ),
    );
    expect(parsed.results).toHaveLength(1);
    expect(parsed.finished).toBe(false);
    expect(parsed.liquidatorError).toBe("Error: boom");
  });

  it("drops a truncated last line", () => {
    const line = formatOptimisticRecord({
      type: "result",
      result: result(ACC_2, false),
    });
    const parsed = parseTrackFile(
      file(START, { type: "result", result: result(ACC_1, false) }) +
        line.slice(0, line.length / 2),
    );
    expect(parsed.results.map(r => r.account)).toEqual([ACC_1]);
    expect(parsed.finished).toBe(false);
  });

  it("throws on an invalid line in the middle", () => {
    const content =
      file(START) +
      '{"type":"result","resu\n' +
      file({ type: "result", result: result(ACC_1, false) }, { type: "end" });
    expect(() => parseTrackFile(content)).toThrow(/line 2/);
  });

  it("leaves both lists absent without a start record", () => {
    const parsed = parseTrackFile(file({ type: "end", error: "Error: boom" }));
    expect(parsed.queued).toBeUndefined();
    expect(parsed.notApplicable).toBeUndefined();
    expect(parsed.results).toEqual([]);
    expect(parsed.finished).toBe(false);
    expect(parsed.liquidatorError).toBe("Error: boom");
  });

  it("parses an empty file", () => {
    expect(parseTrackFile("")).toEqual({ results: [], finished: false });
  });
});

describe("track file round trip", () => {
  const records: OptimisticRecord<bigint>[] = [
    START,
    { type: "result", result: result(ACC_1, false) },
    {
      type: "result",
      result: result(ACC_2, true, "cannot liquidate:\nline two"),
    },
    { type: "end", error: "Error: first\nsecond" },
  ];

  it("writes every record as exactly one line", () => {
    for (const r of records) {
      expect(formatOptimisticRecord(r)).not.toContain("\n");
    }
  });

  it("restores the original values with bigints", () => {
    const parsed = parseTrackFile(file(...records));
    expect(parsed.results).toEqual([
      result(ACC_1, false),
      result(ACC_2, true, "cannot liquidate:\nline two"),
    ]);
    expect(parsed.liquidatorError).toBe("Error: first\nsecond");

    const [r] = parsed.results;
    expect(typeof r.gasUsed).toBe("bigint");
    expect(typeof r.hfBefore).toBe("bigint");
    expect(typeof r.balancesBefore[ASSET]).toBe("bigint");
    expect(r.strategy).toBe("partial");
    if (r.strategy === "partial") {
      expect(typeof r.preview?.amountOut).toBe("bigint");
    }
  });
});
