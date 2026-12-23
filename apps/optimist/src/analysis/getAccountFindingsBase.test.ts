import type { LiquidationFailure } from "@gearbox-protocol/liquidator-v2-config";
import { type Address, isAddressEqual } from "viem";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  optimisticResult,
  SKIPPED,
} from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { getAccountFindingsBase } from "./getAccountFindingsBase";
import type { AccountTrackResult, AccountTracks } from "./getAccountTracks";

const [ACCOUNT] = debtAccounts(loadFixtureState());

// The account's facade is paused, so that it has an annotation
const SDK = loadFixtureSdk(state => {
  for (const m of state.markets) {
    for (const cm of m.creditManagers) {
      if (
        isAddressEqual(cm.creditManager.baseParams.addr, ACCOUNT.creditManager)
      ) {
        cm.creditFacade.isPaused = true;
      }
    }
  }
});

const MESSAGE =
  "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed";

const REVERTED: LiquidationFailure = {
  code: "reverted",
  message: MESSAGE,
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "SafeTransferFailed",
    },
    { label: "Token::USDC", functionName: "transfer", revert: "paused" },
  ],
};

const TX_REVERTED: LiquidationFailure = {
  code: "tx-reverted",
  message: "Executing liquidation: transaction reverted",
};

function accountTracks(tracks: AccountTrackResult[]): AccountTracks {
  return {
    account: ACCOUNT.creditAccount,
    creditManager: ACCOUNT.creditManager,
    tracks,
  };
}

describe("getAccountFindingsBase", () => {
  it("lists failed and missing tracks with their reasons", () => {
    const base = getAccountFindingsBase(
      SDK,
      accountTracks([
        {
          trackId: "full",
          status: "failed",
          result: optimisticResult(ACCOUNT, "full", REVERTED),
        },
        { trackId: "partial", status: "missing", queued: true },
        { trackId: "loss-policy", status: "missing", queued: false },
      ]),
    );
    expect(base).toEqual({
      account: ACCOUNT.creditAccount,
      creditManager: ACCOUNT.creditManager,
      annotation: "paused",
      failures: [
        { trackId: "full", reason: MESSAGE, origin: "USDC.transfer: paused" },
        { trackId: "partial", reason: "not attempted" },
        { trackId: "loss-policy", reason: "not discovered" },
      ],
    });
  });

  it("keeps the whole message of a failure", () => {
    const message = `Executing liquidation: ${"x".repeat(300)}`;
    const base = getAccountFindingsBase(
      SDK,
      accountTracks([
        {
          trackId: "full",
          status: "failed",
          result: optimisticResult(ACCOUNT, "full", {
            ...TX_REVERTED,
            message,
          }),
        },
      ]),
    );
    expect(base.failures).toEqual([{ trackId: "full", reason: message }]);
  });

  it("does not list tracks that skipped, succeeded, failed as a track or do not apply", () => {
    const base = getAccountFindingsBase(
      SDK,
      accountTracks([
        {
          trackId: "full",
          status: "skipped",
          result: optimisticResult(ACCOUNT, "full", SKIPPED),
        },
        {
          trackId: "partial",
          status: "success",
          result: optimisticResult(ACCOUNT, "partial"),
        },
        { trackId: "loss-policy", status: "track-failed" },
        { trackId: "rwa", status: "not-applicable" },
        { trackId: "wallet", status: "missing", queued: false },
      ]),
    );
    expect(base.failures).toEqual([
      { trackId: "wallet", reason: "not discovered" },
    ]);
  });

  it("says once that no liquidator applies when every track is not applicable", () => {
    const base = getAccountFindingsBase(
      SDK,
      accountTracks([
        { trackId: "full", status: "not-applicable" },
        { trackId: "partial", status: "not-applicable" },
      ]),
    );
    expect(base.failures).toEqual([
      { reason: "no liquidator has a strategy for this account" },
    ]);
  });

  it("gives no annotation to an account the SDK does not have", () => {
    const unknown: Address = "0x000000000000000000000000000000000000dEaD";
    const base = getAccountFindingsBase(SDK, {
      ...accountTracks([{ trackId: "full", status: "missing", queued: true }]),
      account: unknown,
    });
    expect(base.account).toBe(unknown);
    expect(base.annotation).toBeUndefined();
    expect(base.failures).toEqual([
      { trackId: "full", reason: "not attempted" },
    ]);
  });
});
