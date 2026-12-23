import { describe, expect, it } from "vitest";

import {
  type FailureReason,
  failureReason,
  formatFailureReason,
  MAX_REASON_LENGTH,
} from "./failureReason.js";
import type { LiquidationFailure, RevertedCall } from "./optimist.js";

const TOP: RevertedCall = {
  contract: "0xD032Ae98974063Aa4F24d65358f947EE198E4944",
  label: "Gearbox::CreditFacadeV3",
  functionName: "liquidateCreditAccount",
  revert: "SafeTransferFailed",
};
const ROUTER: RevertedCall = {
  contract: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  label: "Gearbox::RouterV3",
  functionName: "route",
  revert: "SafeTransferFailed",
};
const TOKEN: RevertedCall = {
  contract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  label: "Token::USDC",
  functionName: "transfer",
  revert: "Paused",
  revertArgs: [7n],
};
const TOP_SUMMARY = "CreditFacadeV3.liquidateCreditAccount: SafeTransferFailed";
const ORIGIN = "USDC.transfer: Paused";

describe("failureReason", () => {
  it.each<[string, LiquidationFailure, FailureReason]>([
    [
      "call revert without a trace",
      {
        code: "reverted",
        message:
          "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
        reverts: [TOP],
      },
      {
        reason:
          "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
      },
    ],
    [
      "call revert that originated deeper",
      {
        code: "reverted",
        message:
          "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
        reverts: [TOP, ROUTER, TOKEN],
      },
      {
        reason:
          "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
        origin: ORIGIN,
      },
    ],
    [
      "mined revert without a trace",
      { code: "tx-reverted", message: "Executing liquidation: reverted" },
      { reason: "Executing liquidation: reverted" },
    ],
    [
      "mined revert of the outermost call",
      {
        code: "tx-reverted",
        message: "Executing liquidation: reverted",
        reverts: [TOP],
      },
      { reason: "Executing liquidation: reverted", origin: TOP_SUMMARY },
    ],
    [
      "mined revert that originated deeper",
      {
        code: "tx-reverted",
        message: "Executing liquidation: reverted",
        reverts: [TOP, ROUTER, TOKEN],
      },
      { reason: "Executing liquidation: reverted", origin: ORIGIN },
    ],
    [
      "originating call without a label",
      {
        code: "tx-reverted",
        message: "Executing liquidation: reverted",
        reverts: [TOP, { functionName: "0x12345678", revert: "OutOfGas" }],
      },
      {
        reason: "Executing liquidation: reverted",
        origin: "0x12345678: OutOfGas",
      },
    ],
    [
      "originating call without a label or a function",
      {
        code: "tx-reverted",
        message: "Executing liquidation: reverted",
        reverts: [{ revert: "0x8d5d5f3e" }],
      },
      { reason: "Executing liquidation: reverted", origin: "0x8d5d5f3e" },
    ],
    [
      "skip",
      {
        code: "skipped",
        reason: "zero-optimal-amount",
        message:
          "Partial liquidation preview: optimal liquidation amount is zero",
      },
      {
        reason:
          "Partial liquidation preview: optimal liquidation amount is zero",
      },
    ],
    [
      "receipt timeout",
      {
        code: "receipt-timeout",
        message:
          "Executing liquidation: transaction submitted, but timed out waiting for its receipt",
      },
      {
        reason:
          "Executing liquidation: transaction submitted, but timed out waiting for its receipt",
      },
    ],
  ])("%s", (_, failure, expected) => {
    expect(failureReason(failure)).toEqual(expected);
  });
});

describe("formatFailureReason", () => {
  it("appends the origin", () => {
    expect(
      formatFailureReason({ reason: "Simulating: reverted", origin: ORIGIN }),
    ).toBe(`Simulating: reverted (origin: ${ORIGIN})`);
  });

  it("does not cut without a limit", () => {
    const reason = "x".repeat(500);
    expect(formatFailureReason({ reason })).toBe(reason);
  });

  it("keeps a line of exactly the limit", () => {
    const reason = "x".repeat(MAX_REASON_LENGTH);
    expect(formatFailureReason({ reason }, MAX_REASON_LENGTH)).toBe(reason);
  });

  it("cuts the end of a reason without an origin", () => {
    const reason = `Preparing for liquidation: ${"x".repeat(200)}`;
    const line = formatFailureReason({ reason }, MAX_REASON_LENGTH);
    expect(line).toHaveLength(MAX_REASON_LENGTH);
    expect(line).toBe(`${reason.slice(0, MAX_REASON_LENGTH - 1)}…`);
  });

  it("cuts the reason and keeps the operation and the origin", () => {
    const reason = `Simulating liquidation: ${"x".repeat(200)}`;
    const line = formatFailureReason(
      { reason, origin: ORIGIN },
      MAX_REASON_LENGTH,
    );
    expect(line).toHaveLength(MAX_REASON_LENGTH);
    expect(line.startsWith("Simulating liquidation: x")).toBe(true);
    expect(line.endsWith(`… (origin: ${ORIGIN})`)).toBe(true);
  });

  it("cuts the whole line when the origin would take most of it", () => {
    const origin = `Token.transfer: ${"y".repeat(150)}`;
    const reason = "Simulating liquidation: reverted";
    const line = formatFailureReason({ reason, origin }, MAX_REASON_LENGTH);
    expect(line).toHaveLength(MAX_REASON_LENGTH);
    expect(line.startsWith(`${reason} (origin: Token.transfer`)).toBe(true);
    expect(line.endsWith("…")).toBe(true);
  });
});
