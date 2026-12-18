import type { OptimisticError } from "@gearbox-protocol/liquidator-v2-config";
import { describe, expect, it } from "vitest";

import { formatOptimisticError } from "./formatOptimisticError";

describe("formatOptimisticError", () => {
  it.each<[string, OptimisticError, string]>([
    [
      "revert with the function",
      {
        code: "reverted",
        step: "simulate",
        reverts: [
          {
            revert: "SafeTransferFailed",
            functionName: "liquidateCreditAccount",
          },
        ],
      },
      "SafeTransferFailed in liquidateCreditAccount",
    ],
    [
      "top-level call of a revert path",
      {
        code: "reverted",
        step: "preview",
        reverts: [
          {
            label: "Gearbox::PartialLiquidator",
            functionName: "previewPartialLiquidation",
            revert: "RouteFailed",
          },
          {
            label: "Gearbox::RouterV3",
            functionName: "routeOneToOneDiff",
            revert: "no optimal edge found",
          },
        ],
      },
      "RouteFailed in previewPartialLiquidation",
    ],
    [
      "revert without a function name",
      { code: "reverted", reverts: [{ revert: "0x532e7bb6" }] },
      "0x532e7bb6",
    ],
    [
      "mined transaction that reverted",
      { code: "tx-reverted", txHash: "0x1234" },
      "transaction reverted",
    ],
    [
      "mined transaction with its revert path",
      {
        code: "tx-reverted",
        txHash: "0x1234",
        reverts: [{ revert: "SafeTransferFailed" }],
      },
      "transaction reverted",
    ],
    [
      "other error, without its name",
      {
        code: "other",
        name: "BaseError",
        message: "cant preview full liquidation: HttpRequestError: HTTP failed",
      },
      "cant preview full liquidation: HttpRequestError: HTTP failed",
    ],
    [
      "skip",
      {
        code: "skipped",
        reason: "zero-optimal-amount",
        message: "optimal liquidation amount is zero",
      },
      "skipped: zero-optimal-amount",
    ],
  ])("%s", (_, error, expected) => {
    expect(formatOptimisticError(error)).toBe(expected);
  });

  it("cuts a message longer than 80 characters", () => {
    const message = `cant preview full liquidation: ${"x".repeat(100)}`;
    const line = formatOptimisticError({
      code: "other",
      name: "Error",
      message,
    });
    expect(line).toHaveLength(80);
    expect(line).toBe(`${message.slice(0, 79)}…`);
  });

  it("keeps a message of exactly 80 characters", () => {
    const message = "x".repeat(80);
    expect(
      formatOptimisticError({ code: "other", name: "Error", message }),
    ).toBe(message);
  });
});
