import {
  type ExecutionReport,
  type Failure,
  filterReportByRole,
  formatFailureReason,
  type RoleFindings,
  type TrackRole,
} from "@gearbox-protocol/liquidator-v2-config";
import type { TokenAmount } from "@gearbox-protocol/sdk/model";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Config } from "../config";
import type { TypedSDK } from "../types";
import {
  type AccountRow,
  buildMessageRows,
  bullet,
  type MessageRows,
} from "./buildMessageRows";
import {
  countNoun,
  formatTokenAmount,
  formatUsd,
  formatValue,
} from "./formatFinding";
import { generateStats } from "./generateStats";
import { accountsSection, linesSection, MessageBudget } from "./MessageBudget";
import type { INotification } from "./types";

/**
 * What a message takes from the optimist config: header tags and the report link
 */
export type MessageConfig = Pick<
  Config,
  "executionId" | "network" | "extraHeaderTag"
>;

interface MessageTitle {
  marker: string;
  text: string;
}

/**
 * One message per role. The report keeps all findings, including omitted rows.
 * @param sdk SDK attached at the fork block
 * @param report full report, used for the footer and the per-manager stats
 * @param roleFindings the entry to render
 */
export function renderMessage(
  sdk: TypedSDK,
  config: MessageConfig,
  report: ExecutionReport,
  { role, findings }: RoleFindings,
): INotification {
  const footer = generateFooter(config, sdk.currentBlock, role);
  if (findings.length === 0) {
    return {
      severe: false,
      md: renderSuccess(sdk, config, report, role, footer),
    };
  }

  const rows = buildMessageRows(sdk, findings, report.tracks);
  const header = generateHeader(config, role, messageTitle(rows));
  const totals = formatTotals(
    rows.failed.length > 0 ? rows.failed : rows.unverified,
  );
  const budget = new MessageBudget(header, footer, totals);

  const [failed, runHealth, other, unverified] = budget.fit([
    accountsSection(rows.failed),
    linesSection(rows.runHealth, "run problem", "Run problems:"),
    linesSection(rows.other, "warning", "Other warnings:"),
    accountsSection(rows.unverified, "Not verified:"),
  ]);

  return {
    severe: rows.severe,
    md: budget.join(failed, runHealth, unverified, other),
  };
}

/**
 * The alert about a run that failed or timed out, sent whatever the role findings are.
 * The report keeps the whole message
 * @param sdk SDK attached at the fork block
 */
export function renderRunFailure(
  sdk: TypedSDK,
  config: MessageConfig,
  failure: Failure,
): INotification {
  const header = generateHeader(config, "service", {
    marker: "❌",
    text: `Run failed: ${formatFailureReason({ reason: failure.message })}`,
  });
  const footer = generateFooter(config, sdk.currentBlock, "service");
  return { severe: true, md: new MessageBudget(header, footer).join() };
}

/**
 * The routine message, the only one that carries per-manager stats
 */
function renderSuccess(
  sdk: TypedSDK,
  config: MessageConfig,
  report: ExecutionReport,
  role: TrackRole,
  footer: Markdown,
): Markdown {
  const header = generateHeader(config, role, {
    marker: "✅",
    text: "optimistic execution finished successfully",
  });
  const budget = new MessageBudget(header, footer);
  const stats = generateStats(sdk, filterReportByRole(report, role));
  return budget.join(...budget.fit([linesSection(stats.map(bullet), "line")]));
}

/**
 * Confirmed failures name the accounts. Without them, accounts that could not be judged
 * or a run health problem make the run inconclusive. Otherwise the message carries other warnings only
 */
function messageTitle({
  severe,
  failed,
  unverified,
  runHealth,
}: MessageRows): MessageTitle {
  if (failed.length > 0) {
    return {
      marker: severe ? "❌" : "⚠️",
      text: `${accountsCount(failed.length)} cannot be liquidated`,
    };
  }
  if (unverified.length > 0 || runHealth.length > 0) {
    return {
      marker: "❓",
      text:
        unverified.length > 0
          ? `run inconclusive: ${accountsCount(unverified.length)} not verified`
          : "run inconclusive",
    };
  }
  return severe
    ? {
        marker: "❌",
        text: "optimistic execution finished with severe warnings",
      }
    : {
        marker: "⚠️",
        text: "optimistic execution finished with some warnings",
      };
}

/**
 * `Debt: $4.21M (3.1M USDC, 420 WETH), Total Value: $4.6M` over the accounts the SDK has.
 * Debt per underlying token is listed largest first
 */
function formatTotals(rows: AccountRow[]): Markdown | undefined {
  const debtByToken = new Map<string, TokenAmount>();
  let debtUsd = 0;
  let collateralUsd = 0;
  for (const { details } of rows) {
    if (!details) {
      continue;
    }
    const { debt, totalValueUsd } = details;
    debtUsd += debt.valueUsd ?? 0;
    collateralUsd += totalValueUsd;
    const key = debt.token.address.toLowerCase();
    const prev = debtByToken.get(key);
    debtByToken.set(key, {
      token: debt.token,
      value: (prev?.value ?? 0n) + debt.value,
      valueUsd: (prev?.valueUsd ?? 0) + (debt.valueUsd ?? 0),
    });
  }
  if (debtByToken.size === 0) {
    return undefined;
  }
  const perToken = [...debtByToken.values()]
    .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))
    .map(formatTokenAmount);
  return md`Debt: ${formatValue(debtUsd, perToken.join(", "))}, Total Value: ${formatUsd(collateralUsd)}`;
}

function accountsCount(n: number): string {
  return countNoun(n, "account");
}

function generateHeader(
  config: MessageConfig,
  role: TrackRole,
  { marker, text }: MessageTitle,
): Markdown {
  const { extraHeaderTag, network } = config;
  const tags = md.join(
    [
      extraHeaderTag,
      network.toUpperCase(),
      role === "manual" ? role : undefined,
    ]
      .filter(Boolean)
      .map(s => `[${s}]`),
    "",
  );
  return md.join([marker, tags, text], " ");
}

function generateFooter(
  config: MessageConfig,
  blockNumber: bigint,
  role: TrackRole,
): Markdown {
  const { executionId } = config;
  const search = role === "manual" ? "?role=manual" : "";
  const link = `https://anvil.gearbox.foundation/optimist/${executionId}${search}`;
  return md.join(
    [
      md`block: ${md.inlineCode(blockNumber)}`,
      md`execution id: ${md.inlineCode(executionId)}`,
      md.link("[report]", link),
    ],
    ", ",
  );
}
