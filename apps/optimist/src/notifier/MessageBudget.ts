import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import { type FitRow, fitRows, type OverflowLine } from "../utils";
import type { AccountRow } from "./buildMessageRows";
import { accountsWord, formatUsd } from "./formatFinding";

// Count escaped MarkdownV2 source conservatively against Telegram's 4096 parsed characters.
const MESSAGE_BUDGET = 4000;
const SECTION_SEPARATOR = "\n\n";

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

  public lines(rows: FitRow[], heading?: string): Markdown | undefined {
    return this.#fit(rows, moreLine, heading);
  }

  public accounts(rows: AccountRow[], heading?: string): Markdown | undefined {
    return this.#fit(rows, moreAccountsLine, heading);
  }

  public join(...sections: (Markdown | undefined)[]): Markdown {
    const body = sections.filter(section => section !== undefined);
    return md.join([this.#header, ...body, this.#footer], SECTION_SEPARATOR);
  }

  #fit<T extends FitRow>(
    rows: T[],
    overflow: OverflowLine<T>,
    heading?: string,
  ): Markdown | undefined {
    if (rows.length === 0 || this.#remaining <= SECTION_SEPARATOR.length) {
      return undefined;
    }
    const title = heading ? md`${heading}` : undefined;
    const titleSize = title ? title.toString().length + 1 : 0;
    const available = this.#remaining - SECTION_SEPARATOR.length - titleSize;
    const lines = fitRows(rows, available, overflow);
    const section = md.join(title ? [title, ...lines] : lines, "\n");
    const size = section.toString().length + SECTION_SEPARATOR.length;
    // fitRows always returns an overflow line, even if that alone is too long.
    if (size > this.#remaining) {
      return undefined;
    }
    this.#remaining -= size;
    return section;
  }
}

function moreLine(dropped: FitRow[]): Markdown {
  return md`... and ${dropped.length} more`;
}

function moreAccountsLine(dropped: AccountRow[]): Markdown {
  const debt = dropped.reduce((sum, row) => sum + row.debtUsd, 0);
  const n = dropped.length;
  return md`... and ${n} more ${accountsWord(n)} (${formatUsd(debt)} debt)`;
}
