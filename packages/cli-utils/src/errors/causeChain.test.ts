import { expect, it } from "vitest";

import { causeChain } from "./causeChain.js";

it("lists the value and its causes, outermost first", () => {
  const inner = { code: -32000, message: "header not found" };
  const middle = new Error("middle", { cause: inner });
  const outer = new Error("outer", { cause: middle });
  expect(causeChain(outer)).toEqual([outer, middle, inner]);
});

it("stops at the first repeated value", () => {
  const a = new Error("a");
  const b = new Error("b", { cause: a });
  a.cause = b;
  expect(causeChain(a)).toEqual([a, b]);
});

it("returns non-errors as a chain of one, and nothing for null", () => {
  expect(causeChain("boom")).toEqual(["boom"]);
  expect(causeChain(null)).toEqual([]);
  expect(causeChain(undefined)).toEqual([]);
});
