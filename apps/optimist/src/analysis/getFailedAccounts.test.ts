import type {
  ExecutionReport,
  MarketCheckResult,
  OptimisticResult,
  WhitelistEntry,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { getFailedAccounts } from "./getFailedAccounts";

const ACC_1: Address = "0x1111111111111111111111111111111111111111";
const ACC_2: Address = "0x2222222222222222222222222222222222222222";
const CM: Address = "0x3333333333333333333333333333333333333333";
const ASSET: Address = "0x4444444444444444444444444444444444444444";
const ACC_CHECKSUMMED: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";

type Outcome = "success" | "warning" | "error";

function result(
  account: Address,
  trackId: string,
  outcome: Outcome,
): OptimisticResult {
  return {
    account,
    trackId,
    creditManager: CM,
    balancesBefore: { [ASSET]: "100" },
    error:
      outcome === "warning"
        ? {
            code: "skipped",
            reason: "zero-optimal-amount",
            message: "not attempted",
          }
        : outcome === "error"
          ? { code: "reverted", revert: "SafeTransferFailed" }
          : undefined,
  } as OptimisticResult;
}

function marketCheck(
  account: Address,
  marketBlocked: boolean,
): MarketCheckResult {
  return {
    check: "test",
    title: "Test",
    account,
    marketBlocked,
    summary: "test",
  };
}

function report(
  results: OptimisticResult[],
  whitelist: Address[] = [],
  marketChecks: MarketCheckResult[] = [],
): Pick<ExecutionReport, "results" | "whitelist" | "marketChecks"> {
  return {
    results,
    whitelist: whitelist.map(address => ({ address }) as WhitelistEntry),
    marketChecks,
  };
}

const withWhitelist = { useWhitelist: true, useMarketChecks: true };

describe("getFailedAccounts", () => {
  it("returns nothing when every account succeeded on some track", () => {
    const r = report([
      result(ACC_1, "full", "error"),
      result(ACC_1, "partial", "success"),
      result(ACC_2, "full", "success"),
    ]);
    expect(getFailedAccounts(r, withWhitelist)).toEqual([]);
  });

  it("treats warnings as neutral", () => {
    const r = report([
      result(ACC_1, "full", "error"),
      result(ACC_1, "partial", "warning"),
      result(ACC_2, "full", "warning"),
    ]);
    expect(getFailedAccounts(r, withWhitelist)).toEqual([
      { acc: ACC_1, cm: CM },
    ]);
  });

  it.each([
    ["account", ACC_1],
    ["credit manager", CM],
    ["asset", ASSET],
  ])("skips accounts whose %s is whitelisted", (_, address) => {
    const r = report([result(ACC_1, "full", "error")], [address]);
    expect(getFailedAccounts(r, withWhitelist)).toEqual([]);
  });

  it("ignores the whitelist when asked to", () => {
    const r = report([result(ACC_1, "full", "error")], [ACC_1]);
    expect(
      getFailedAccounts(r, { useWhitelist: false, useMarketChecks: true }),
    ).toEqual([{ acc: ACC_1, cm: CM }]);
  });

  describe("market checks", () => {
    it("skips market-blocked accounts", () => {
      const r = report(
        [
          result(ACC_CHECKSUMMED, "full", "error"),
          result(ACC_2, "full", "error"),
        ],
        [],
        [marketCheck(ACC_CHECKSUMMED, true)],
      );
      expect(getFailedAccounts(r, withWhitelist)).toEqual([
        { acc: ACC_2, cm: CM },
      ]);
    });

    it("changes nothing when the check did not block the account", () => {
      const r = report(
        [result(ACC_1, "full", "error")],
        [],
        [marketCheck(ACC_1, false)],
      );
      expect(getFailedAccounts(r, withWhitelist)).toEqual([
        { acc: ACC_1, cm: CM },
      ]);
    });

    it("ignores the verdict when asked to", () => {
      const r = report(
        [result(ACC_1, "full", "error")],
        [],
        [marketCheck(ACC_1, true)],
      );
      expect(
        getFailedAccounts(r, { useWhitelist: true, useMarketChecks: false }),
      ).toEqual([{ acc: ACC_1, cm: CM }]);
    });

    it.each([true, false])(
      "keeps out a market-blocked account that succeeded on another track (useMarketChecks: %s)",
      useMarketChecks => {
        const r = report(
          [result(ACC_1, "full", "error"), result(ACC_1, "partial", "success")],
          [],
          [marketCheck(ACC_1, true)],
        );
        expect(
          getFailedAccounts(r, { useWhitelist: true, useMarketChecks }),
        ).toEqual([]);
      },
    );
  });
});
