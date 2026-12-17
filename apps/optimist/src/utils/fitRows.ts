import type { Markdown } from "@vlad-yakovlev/telegram-md";

/**
 * A row of a message section, with whatever its overflow line needs to know about it
 */
export interface FitRow {
  md: Markdown;
}

export type OverflowLine<T extends FitRow> = (dropped: T[]) => Markdown;

export interface FittedRows {
  /** Lines to join with the separator: the kept rows, then the overflow line if some were dropped */
  lines: Markdown[];
  /** How many leading rows were kept */
  kept: number;
}

/**
 * Keeps the leading rows while they fit into `budget` characters of MarkdownV2 source,
 * counting the separators that join them. When some rows do not fit, they are replaced
 * by one line built by `overflow`, which counts against the budget too.
 * The overflow line is returned even when not a single row fits
 * @param rows in the order they are shown, most important first
 * @param overflow line that stands for the rows that were dropped
 * @param separator what the lines are joined with
 */
export function fitRows<T extends FitRow>(
  rows: T[],
  budget: number,
  overflow: OverflowLine<T>,
  separator = "\n",
): FittedRows {
  const lines = rows.map(r => r.md);
  const gap = (i: number): number => (i > 0 ? separator.length : 0);
  // `end[i]` is the length of the first i rows joined with the separator
  const end = [0];
  lines.forEach((line, i) => {
    end.push(end[i] + gap(i) + line.toString().length);
  });
  if (end[rows.length] <= budget) {
    return { lines, kept: rows.length };
  }
  for (let kept = rows.length - 1; kept >= 0; kept--) {
    const line = overflow(rows.slice(kept));
    const size = end[kept] + gap(kept) + line.toString().length;
    if (kept === 0 || size <= budget) {
      return { lines: [...lines.slice(0, kept), line], kept };
    }
  }
  return { lines: [], kept: 0 };
}
