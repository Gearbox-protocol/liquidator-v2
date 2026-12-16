import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { describe, expect, it } from "vitest";

import { type FitRow, fitRows } from "./fitRows";

/**
 * Ten rows of ten characters each, none of which MarkdownV2 escapes
 */
const ROWS: FitRow[] = Array.from({ length: 10 }, (_, i) => ({
  md: md`row ${i} abcd`,
}));

function overflow(dropped: FitRow[]): Markdown {
  return md`more ${dropped.length}`;
}

function text(lines: Markdown[]): string[] {
  return lines.map(l => l.toString());
}

describe("fitRows", () => {
  it("keeps every row when they all fit", () => {
    // 10 rows of 10 characters and 9 line breaks
    expect(fitRows(ROWS, 109, overflow)).toEqual(ROWS.map(r => r.md));
  });

  it("drops the trailing rows and makes room for the overflow line", () => {
    // 3 rows and their breaks take 32, the overflow line `more 7` and its break 7 more
    expect(text(fitRows(ROWS, 39, overflow))).toEqual([
      "row 0 abcd",
      "row 1 abcd",
      "row 2 abcd",
      "more 7",
    ]);
    // one character less: the third row goes too
    expect(text(fitRows(ROWS, 38, overflow))).toEqual([
      "row 0 abcd",
      "row 1 abcd",
      "more 8",
    ]);
  });

  it("counts the escaped source", () => {
    const rows = [{ md: md`a.b` }, { md: md`c.d` }, { md: md`e.f` }];
    // the three rows with their breaks take 14 escaped, 11 as displayed
    expect(text(fitRows(rows, 12, overflow))).toEqual(["a\\.b", "more 2"]);
  });

  it("returns the overflow line alone when not a single row fits", () => {
    expect(text(fitRows(ROWS, 5, overflow))).toEqual(["more 10"]);
    expect(text(fitRows(ROWS, -100, overflow))).toEqual(["more 10"]);
  });

  it("returns nothing for no rows", () => {
    expect(fitRows([], 0, overflow)).toEqual([]);
  });
});
