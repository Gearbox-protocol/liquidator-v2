import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { type FitRow, fitRows, type OverflowLine } from "../utils";
import type { AccountRow } from "./buildMessageRows";
import { countNoun, formatUsd } from "./formatFinding";

// Count escaped MarkdownV2 source conservatively against Telegram's 4096 parsed characters.
const MESSAGE_BUDGET = 4000;
const SECTION_SEPARATOR = "\n\n";
const LINE_SEPARATOR = "\n";

/**
 * A part of the message body that shrinks to the space it is given
 */
export interface MessageSection {
  /** The section as one line, shown when not a single row fits. The least it takes */
  collapsed: Markdown;
  /** The heading and the leading rows that fit into `budget` characters, or `collapsed` */
  fit: (budget: number) => Markdown;
}

interface SectionLayout<T extends FitRow> {
  heading?: string;
  /** Joins the heading, the rows and the overflow line */
  separator: string;
  /** Stands for the rows that did not fit */
  overflow: OverflowLine<T>;
  collapsed: Markdown;
}

/** Fit sections in priority order, then join them in reading order. */
export class MessageBudget {
  readonly #header: Markdown;
  readonly #footer: Markdown;
  #remaining: number;

  constructor(header: Markdown, footer: Markdown, totals?: Markdown) {
    this.#header = totals
      ? md.join([header, totals], SECTION_SEPARATOR)
      : header;
    this.#footer = footer;
    this.#remaining = MESSAGE_BUDGET - this.join().toString().length;
  }

  /**
   * Each section gets the space left by the ones before it, minus the collapsed form
   * of the ones after it, so that no section is dropped
   * @param sections in priority order
   * @returns the fitted sections in the same order
   */
  public fit(
    sections: (MessageSection | undefined)[],
  ): (Markdown | undefined)[] {
    let reserved = 0;
    for (const section of sections) {
      if (section) {
        reserved += sectionSize(section.collapsed);
      }
    }
    return sections.map(section => {
      if (!section) {
        return undefined;
      }
      reserved -= sectionSize(section.collapsed);
      const budget = this.#remaining - reserved - SECTION_SEPARATOR.length;
      const fitted = section.fit(budget);
      this.#remaining -= sectionSize(fitted);
      return fitted;
    });
  }

  public join(...sections: (Markdown | undefined)[]): Markdown {
    const body = sections.filter(section => section !== undefined);
    return md.join([this.#header, ...body, this.#footer], SECTION_SEPARATOR);
  }
}

/**
 * One row per line, e.g. `Run problems: 3, see report` when collapsed
 * @param noun what a row is, in singular, for the overflow line
 * @param heading line above the rows, ends with a colon
 */
export function linesSection(
  rows: FitRow[],
  noun: string,
  heading?: string,
): MessageSection | undefined {
  const n = rows.length;
  return section(rows, {
    heading,
    separator: LINE_SEPARATOR,
    overflow: dropped =>
      md`... and ${countNoun(dropped.length, `more ${noun}`)}`,
    collapsed: heading
      ? md`${heading} ${n}, see report`
      : md`${countNoun(n, noun)}, see report`,
  });
}

/**
 * Account rows with a blank line between them,
 * e.g. `Not verified: 14 accounts ($1.2M debt), see report` when collapsed
 * @param heading line above the rows, ends with a colon
 */
export function accountsSection(
  rows: AccountRow[],
  heading?: string,
): MessageSection | undefined {
  const all = accountsWithDebt(rows);
  return section(rows, {
    heading,
    separator: SECTION_SEPARATOR,
    overflow: dropped =>
      md`... and ${accountsWithDebt(dropped, "more account")}`,
    collapsed: md`${heading ? `${heading} ` : ""}${all}, see report`,
  });
}

function section<T extends FitRow>(
  rows: T[],
  { heading, separator, overflow, collapsed }: SectionLayout<T>,
): MessageSection | undefined {
  if (rows.length === 0) {
    return undefined;
  }
  const title = heading ? md`${heading}` : undefined;
  const titleSize = title ? title.toString().length + separator.length : 0;
  return {
    collapsed,
    fit: budget => {
      const { lines, kept } = fitRows(
        rows,
        budget - titleSize,
        overflow,
        separator,
      );
      if (kept === 0) {
        return collapsed;
      }
      return md.join(title ? [title, ...lines] : lines, separator);
    },
  };
}

/**
 * `8 accounts ($315K debt)`, or `8 more accounts ($315K debt)` with `noun` = `more account`
 */
function accountsWithDebt(rows: AccountRow[], noun = "account"): string {
  const debt = rows.reduce((sum, row) => sum + row.debtUsd, 0);
  return `${countNoun(rows.length, noun)} (${formatUsd(debt)} debt)`;
}

/**
 * Size of the section in the message, with the separator before it
 */
function sectionSize(section: Markdown): number {
  return section.toString().length + SECTION_SEPARATOR.length;
}
