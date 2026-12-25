import type {
  LiquidationFailure,
  OptimisticResult,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  mustFind,
  optimisticResult,
  REVERTED,
  SKIPPED,
  stateAccounts,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureState } from "../test-utils/sdkFixture";
import {
  type AccountTrackResult,
  type AccountTrackStatus,
  getAccountTracks,
} from "./getAccountTracks";

const STATE = loadFixtureState();
const [ACCOUNT, FILLER] = debtAccounts(STATE);

interface StatusCase {
  name: string;
  /** Result the track wrote for the account; none when absent */
  result?: "success" | "skipped" | "failed";
  /** Start record list the account is in, besides having a result */
  list?: "queued" | "notApplicable";
  /** The track did not run to the end */
  killed?: boolean;
  expected: AccountTrackStatus;
  /** Expected `queued` flag, only set for `missing` */
  queued?: boolean;
}

const CASES: StatusCase[] = [
  { name: "result without failure", result: "success", expected: "success" },
  { name: "skipped result", result: "skipped", expected: "skipped" },
  { name: "reverted result", result: "failed", expected: "failed" },
  {
    name: "result written before the track was killed",
    result: "success",
    killed: true,
    expected: "success",
  },
  {
    name: "in notApplicable",
    list: "notApplicable",
    expected: "not-applicable",
  },
  {
    name: "in notApplicable of a track that failed later",
    list: "notApplicable",
    killed: true,
    expected: "not-applicable",
  },
  {
    name: "queued without a result",
    list: "queued",
    expected: "missing",
    queued: true,
  },
  { name: "not discovered", expected: "missing", queued: false },
  {
    name: "no result on a killed track",
    list: "queued",
    killed: true,
    expected: "track-failed",
  },
];

const FAILURES: Record<
  NonNullable<StatusCase["result"]>,
  LiquidationFailure | undefined
> = {
  success: undefined,
  skipped: SKIPPED,
  failed: REVERTED,
};

describe("getAccountTracks", () => {
  it.each(CASES)("$name", c => {
    const queued: Address[] = [FILLER.creditAccount];
    const notApplicable: Address[] = [];
    const results: OptimisticResult[] = [optimisticResult(FILLER, "full")];
    if (c.result) {
      queued.push(ACCOUNT.creditAccount);
      results.push(optimisticResult(ACCOUNT, "full", FAILURES[c.result]));
    }
    if (c.list === "queued") {
      queued.push(ACCOUNT.creditAccount);
    } else if (c.list === "notApplicable") {
      notApplicable.push(ACCOUNT.creditAccount);
    }
    const report = executionReport(STATE, {
      tracks: [
        trackReport("full", { queued, notApplicable, finished: !c.killed }),
      ],
      results,
    });

    const account = getAccountTracks(report).find(
      a => a.account === ACCOUNT.creditAccount,
    );
    const expected: AccountTrackResult = {
      trackId: "full",
      status: c.expected,
      result: results.find(r => r.account === ACCOUNT.creditAccount),
      queued: c.queued,
    };
    expect(account?.tracks).toEqual([expected]);
  });

  it("has one entry per account with debt or with a result, with one entry per track", () => {
    const zeroDebt = mustFind(stateAccounts(STATE), a => a.debt === 0n);
    const report = executionReport(STATE, {
      tracks: [
        trackReport("full", { queued: [FILLER.creditAccount] }),
        trackReport("partial", { queued: [zeroDebt.creditAccount] }),
      ],
      results: [
        optimisticResult(FILLER, "full"),
        optimisticResult(zeroDebt, "partial", SKIPPED),
      ],
    });

    const accounts = getAccountTracks(report);

    expect(accounts.map(a => a.account)).toEqual([
      ...debtAccounts(STATE).map(a => a.creditAccount),
      zeroDebt.creditAccount,
    ]);
    expect(accounts.at(-1)?.creditManager).toBe(zeroDebt.creditManager);
    for (const a of accounts) {
      expect(a.tracks.map(t => t.trackId)).toEqual(["full", "partial"]);
    }
  });

  it("matches results and start records to accounts regardless of address case", () => {
    const report = executionReport(STATE, {
      tracks: [
        trackReport("full", {
          queued: [FILLER.creditAccount.toLowerCase() as Address],
          notApplicable: [ACCOUNT.creditAccount.toLowerCase() as Address],
        }),
      ],
      results: [
        {
          ...optimisticResult(FILLER, "full"),
          account: FILLER.creditAccount.toLowerCase() as Address,
        },
      ],
    });

    const accounts = getAccountTracks(report);

    expect(accounts).toHaveLength(debtAccounts(STATE).length);
    const statusOf = (account: Address): AccountTrackStatus | undefined =>
      accounts.find(a => a.account === account)?.tracks[0].status;
    expect(statusOf(FILLER.creditAccount)).toBe("success");
    expect(statusOf(ACCOUNT.creditAccount)).toBe("not-applicable");
  });
});
