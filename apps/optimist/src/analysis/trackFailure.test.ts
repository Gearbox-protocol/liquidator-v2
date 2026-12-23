import type {
  ContainerExit,
  TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  optimisticResult,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureState } from "../test-utils/sdkFixture";
import { trackFailure } from "./trackFailure";

const STATE = loadFixtureState();
const ACCOUNTS = debtAccounts(STATE);
const [ACC_1, ACC_2, ACC_3] = ACCOUNTS;
const REPORT = executionReport(STATE);

function exit(exitCode: number, oomKilled = false): ContainerExit {
  return { exitCode, oomKilled, finishedAt: new Date(0) };
}

/**
 * Track that wrote a start record with one queued account and liquidated it
 */
function healthy(fields: Partial<TrackReport> = {}): TrackReport {
  return trackReport("full", {
    queued: [ACC_1.creditAccount],
    notApplicable: [],
    liquidator: exit(0),
    ...fields,
  });
}

const HEALTHY_REPORT = executionReport(STATE, {
  results: [optimisticResult(ACC_1, "full")],
});

const SCAN_FAILED = "Failed to scan credit accounts: RPC request timed out";
const SETUP_TIMED_OUT =
  "Timed out waiting for confirmation of zeroing collateral LTs";

describe("trackFailure", () => {
  it.each<[string, Partial<TrackReport>, string]>([
    ["anvil exited", { anvil: exit(137) }, "Anvil exited with code 137"],
    [
      "anvil was killed for memory",
      { anvil: exit(137, true) },
      "Anvil exited with code 137, out of memory",
    ],
    [
      "liquidator exited with an error code and no end record",
      { liquidator: exit(1), finished: false },
      "Liquidator exited with code 1",
    ],
    [
      "setup timed out before the liquidator started",
      {
        failure: { message: SETUP_TIMED_OUT },
        liquidator: undefined,
        finished: false,
      },
      SETUP_TIMED_OUT,
    ],
    [
      "degen NFT mint reverted",
      {
        failure: {
          message: "Failed to mint the degen NFT: transaction reverted",
        },
        liquidator: undefined,
        finished: false,
      },
      "Failed to mint the degen NFT: transaction reverted",
    ],
    [
      "liquidator crashed at startup with exit 1",
      {
        liquidatorFailure: { message: SCAN_FAILED },
        liquidator: exit(1),
        finished: false,
      },
      `${SCAN_FAILED} (liquidator exited with code 1)`,
    ],
    [
      "liquidator registration failed with exit 1",
      {
        liquidatorFailure: {
          message:
            "Failed to deploy Aave V310: deployment transaction reverted",
        },
        liquidator: exit(1),
        finished: false,
      },
      "Failed to deploy Aave V310: deployment transaction reverted (liquidator exited with code 1)",
    ],
    [
      "liquidator terminated with a failure and exit 0",
      { liquidatorFailure: { message: SCAN_FAILED }, finished: false },
      SCAN_FAILED,
    ],
    [
      "liquidator wrote malformed output",
      { failure: { message: "Invalid liquidator output on line 4" } },
      "Invalid liquidator output on line 4",
    ],
    [
      "liquidator produced no results file",
      {
        failure: { message: "Liquidator produced no results file" },
        finished: false,
      },
      "Liquidator produced no results file",
    ],
    [
      "liquidator wrote no end record",
      { finished: false },
      "Liquidator did not finish",
    ],
  ])("%s", (_, fields, expected) => {
    expect(
      trackFailure(REPORT, healthy({ ...fields, queued: undefined })),
    ).toBe(expected);
  });

  it.each<[string, Partial<TrackReport>]>([
    ["an empty start record", { queued: [], notApplicable: [] }],
    ["no start record", { queued: undefined, notApplicable: undefined }],
  ])("reports a finished track with %s", (_, fields) => {
    expect(trackFailure(REPORT, healthy(fields))).toBe(
      `Liquidator scanned no accounts, expected ${ACCOUNTS.length}`,
    );
  });

  it("does not report a finished track that scanned no accounts when none were expected", () => {
    const noDebt = executionReport({
      ...STATE,
      plugins: {
        accounts: {
          version: STATE.plugins.accounts.version,
          loaded: true,
          accounts: [],
        },
      },
    });
    expect(
      trackFailure(noDebt, healthy({ queued: [], notApplicable: [] })),
    ).toBeUndefined();
  });

  it("does not report a finished track", () => {
    expect(trackFailure(HEALTHY_REPORT, healthy())).toBeUndefined();
  });

  it("does not report a finished track with no results whose accounts are all not applicable", () => {
    const track = healthy({
      queued: [],
      notApplicable: ACCOUNTS.map(a => a.creditAccount),
    });
    expect(trackFailure(REPORT, track)).toBeUndefined();
  });

  it("applies the first rule that matches", () => {
    const everything: Partial<TrackReport> = {
      queued: undefined,
      anvil: exit(124),
      liquidator: exit(1),
      failure: { message: "Failed to read the liquidator results file: EIO" },
      liquidatorFailure: { message: SCAN_FAILED },
      finished: false,
    };
    expect(trackFailure(REPORT, healthy(everything))).toBe(
      "Anvil exited with code 124",
    );
    expect(
      trackFailure(REPORT, healthy({ ...everything, anvil: undefined })),
    ).toBe(
      "Failed to read the liquidator results file: EIO (liquidator exited with code 1)",
    );
    expect(
      trackFailure(
        REPORT,
        healthy({ ...everything, anvil: undefined, failure: undefined }),
      ),
    ).toBe(`${SCAN_FAILED} (liquidator exited with code 1)`);
    expect(
      trackFailure(
        REPORT,
        healthy({
          ...everything,
          anvil: undefined,
          liquidator: undefined,
          failure: undefined,
        }),
      ),
    ).toBe(SCAN_FAILED);
  });

  it("says how many queued accounts the track attempted", () => {
    const report = executionReport(STATE, {
      results: [
        optimisticResult(ACC_1, "full"),
        optimisticResult(ACC_2, "partial"),
      ],
    });
    const track = healthy({
      queued: [ACC_1.creditAccount, ACC_2.creditAccount, ACC_3.creditAccount],
      anvil: exit(137),
      finished: false,
    });
    expect(trackFailure(report, track)).toBe(
      "Anvil exited with code 137, 1 of 3 accounts attempted",
    );
  });

  it("puts the reason before the exit code and the count of a partially completed run", () => {
    const report = executionReport(STATE, {
      results: [optimisticResult(ACC_1, "full")],
    });
    const track = healthy({
      queued: [ACC_1.creditAccount, ACC_2.creditAccount, ACC_3.creditAccount],
      liquidatorFailure: { message: SCAN_FAILED },
      liquidator: exit(1),
      finished: false,
    });
    expect(trackFailure(report, track)).toBe(
      `${SCAN_FAILED} (liquidator exited with code 1), 1 of 3 accounts attempted`,
    );
  });

  it("never says track in a reason", () => {
    const reasons = [
      { anvil: exit(137, true) },
      { liquidator: exit(1) },
      { finished: false },
      { failure: { message: SETUP_TIMED_OUT } },
      { liquidatorFailure: { message: SCAN_FAILED }, liquidator: exit(1) },
      { queued: [], notApplicable: [] },
    ].map(fields => trackFailure(REPORT, healthy(fields)));
    for (const reason of reasons) {
      expect(reason).toBeDefined();
      expect(reason).not.toMatch(/\btracks?\b/i);
    }
  });
});
