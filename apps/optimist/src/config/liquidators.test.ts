import { describe, expect, it } from "vitest";

import { LiquidatorConfig } from "./liquidators";

function parseId(id: string): boolean {
  return LiquidatorConfig.safeParse({ id, name: "Track" }).success;
}

describe("LiquidatorConfig id", () => {
  it("accepts letters, digits and underscores", () => {
    expect(parseId("wallet_partial")).toBe(true);
    expect(parseId("Full2")).toBe(true);
  });

  it.each(["wallet-partial", "a/b", "../x", "full.json", "x"])(
    "rejects %s",
    id => {
      expect(parseId(id)).toBe(false);
    },
  );
});
