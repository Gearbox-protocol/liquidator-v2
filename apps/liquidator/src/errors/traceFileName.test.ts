import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { traceFileName } from "./traceFileName.js";

const ACC: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";

describe("traceFileName", () => {
  it("uses lowercased credit account and suffix", () => {
    expect(traceFileName({ creditAccount: ACC, suffix: "wallet_full" })).toBe(
      "0xd032ae98974063aa4f24d65358f947ee198e4944_wallet_full.trace",
    );
  });

  it("uses json extension when cast runs with --json", () => {
    expect(
      traceFileName({ creditAccount: ACC, suffix: "full", json: true }),
    ).toBe("0xd032ae98974063aa4f24d65358f947ee198e4944_full.json");
  });

  it("uses random suffix when suffix is not set", () => {
    const name = traceFileName({ creditAccount: ACC });
    expect(name).toMatch(
      /^0xd032ae98974063aa4f24d65358f947ee198e4944_[A-Za-z0-9_-]+\.trace$/,
    );
    expect(name).not.toBe(traceFileName({ creditAccount: ACC }));
  });

  it("is random when credit account is not set", () => {
    const name = traceFileName({ suffix: "full", json: true });
    expect(name).toMatch(/^[A-Za-z0-9_-]+\.json$/);
    expect(name).not.toContain("full");
  });
});
