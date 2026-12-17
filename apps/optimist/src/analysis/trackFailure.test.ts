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

describe("trackFailure", () => {
  it.each<[string, Partial<TrackReport>, string]>([
    ["anvil exited", { anvil: exit(137) }, "anvil exited with code 137"],
    [
      "anvil was killed for memory",
      { anvil: exit(137, true) },
      "anvil exited with code 137, out of memory",
    ],
    [
      "liquidator exited with an error code",
      { liquidator: exit(1) },
      "liquidator exited with code 1",
    ],
    [
      "optimist failed to run the track",
      { error: "failed to pull docker image" },
      "failed to pull docker image",
    ],
    [
      "liquidator terminated with an error",
      { liquidatorError: "out of gas" },
      "liquidator failed: out of gas",
    ],
    [
      "liquidator did not finish",
      { finished: false },
      "liquidator did not finish",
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
      `scanned no accounts, expected ${ACCOUNTS.length}`,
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
      error: "track error",
      liquidatorError: "liquidator error",
      finished: false,
    };
    expect(trackFailure(REPORT, healthy(everything))).toBe(
      "anvil exited with code 124",
    );
    expect(
      trackFailure(REPORT, healthy({ ...everything, anvil: undefined })),
    ).toBe("liquidator exited with code 1");
    expect(
      trackFailure(
        REPORT,
        healthy({ ...everything, anvil: undefined, liquidator: exit(0) }),
      ),
    ).toBe("track error");
    expect(
      trackFailure(
        REPORT,
        healthy({
          ...everything,
          anvil: undefined,
          liquidator: undefined,
          error: undefined,
        }),
      ),
    ).toBe("liquidator failed: liquidator error");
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
      "anvil exited with code 137, 1 of 3 accounts attempted",
    );
  });
});
