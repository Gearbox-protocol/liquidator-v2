import type { Markdown } from "@vlad-yakovlev/telegram-md";

/**
 * A row of a message section, with whatever its overflow line needs to know about it
 */
export interface FitRow {
  md: Markdown;
}

export type OverflowLine<T extends FitRow> = (dropped: T[]) => Markdown;

/**
 * Keeps the leading rows while they fit into `budget` characters of MarkdownV2 source,
 * counting the line breaks that join them. When some rows do not fit, they are replaced
 * by one line built by `overflow`, which counts against the budget too.
 * The overflow line is returned even when not a single row fits
 * @param rows in the order they are shown, most important first
 * @param overflow line that stands for the rows that were dropped
 * @returns lines to join with line breaks
 */
export function fitRows<T extends FitRow>(
  rows: T[],
  budget: number,
  overflow: OverflowLine<T>,
): Markdown[] {
  const lines = rows.map(r => r.md);
  // `end[i]` is the length of the first i rows joined with line breaks
  const end = [0];
  lines.forEach((line, i) => {
    end.push(end[i] + (i > 0 ? 1 : 0) + line.toString().length);
  });
  if (end[rows.length] <= budget) {
    return lines;
  }
  for (let kept = rows.length - 1; kept >= 0; kept--) {
    const line = overflow(rows.slice(kept));
    const size = end[kept] + (kept > 0 ? 1 : 0) + line.toString().length;
    if (kept === 0 || size <= budget) {
      return [...lines.slice(0, kept), line];
    }
  }
  return [];
}
