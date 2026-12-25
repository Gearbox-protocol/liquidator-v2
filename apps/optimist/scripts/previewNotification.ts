/**
 * Sends the Telegram messages optimist would send for a made-up run.
 *
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_CHANNEL_ID=-100... \
 *     pnpm exec tsx scripts/previewNotification.ts <scenario id...|all> [--dry-run]
 *
 * `--dry-run` prints the messages and sends nothing.
 */
import { spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  reportRoles,
  type TrackRole,
} from "@gearbox-protocol/liquidator-v2-config";
import { md } from "@vlad-yakovlev/telegram-md";

import { ExecutionAnalyzer } from "../src/analysis";
import { Config } from "../src/config";
import DI from "../src/di";
import { Notifier } from "../src/notifier";
import { renderMessage, renderRunFailure } from "../src/notifier/renderMessage";
import {
  debtAccounts,
  executionReport,
} from "../src/test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../src/test-utils/sdkFixture";
import { SCENARIOS, type Scenario } from "./notificationScenarios";

// Telegram allows 20 messages per minute to a group
const SEND_INTERVAL_MS = 3_000;
const DEFAULT_ROLES: TrackRole[] = ["service"];

interface TelegramTarget {
  token: string;
  channel: string;
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const ids = args.filter(a => a !== "--dry-run");
const selected = ids.includes("all")
  ? SCENARIOS
  : ids.map(id => SCENARIOS.find(s => s.id === id));

if (ids.length === 0 || selected.some(s => s === undefined)) {
  const unknown = ids.filter(
    id => id !== "all" && !SCENARIOS.some(s => s.id === id),
  );
  if (unknown.length > 0) {
    console.error(`unknown scenario: ${unknown.join(", ")}\n`);
  }
  console.error(
    "usage: previewNotification.ts <scenario id...|all> [--dry-run]\n",
  );
  for (const s of SCENARIOS) {
    console.error(`  ${s.id.padEnd(24)}${s.description}`);
  }
  process.exit(1);
}

const scenarios = selected.filter(s => s !== undefined);
const target = dryRun ? undefined : telegramTarget();

if (scenarios.length === 1) {
  await runScenario(scenarios[0], target);
} else {
  // DI refuses to replace an instance, so each scenario gets its own process
  const script = fileURLToPath(import.meta.url);
  for (const [i, s] of scenarios.entries()) {
    if (i > 0 && target) {
      await setTimeout(SEND_INTERVAL_MS);
    }
    const flags = dryRun ? ["--dry-run"] : [];
    const { status } = spawnSync(
      process.execPath,
      [...process.execArgv, script, s.id, ...flags],
      { stdio: "inherit" },
    );
    if (status !== 0) {
      process.exit(status ?? 1);
    }
  }
}

function telegramTarget(): TelegramTarget {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const channel = process.env.TELEGRAM_CHANNEL_ID;
  if (!token || !channel) {
    console.error(
      "set TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID, or pass --dry-run",
    );
    process.exit(1);
  }
  if (!channel.startsWith("-")) {
    console.error("TELEGRAM_CHANNEL_ID must start with '-'");
    process.exit(1);
  }
  return { token, channel };
}

async function runScenario(
  scenario: Scenario,
  telegram: TelegramTarget | undefined,
): Promise<void> {
  const state = loadFixtureState();
  scenario.patch?.(state);
  const sdk = loadFixtureSdk(scenario.patch);
  const { report: fields, executionFindings = [] } = scenario.build({
    state,
    accounts: debtAccounts(state),
  });

  const config = Config.parse({
    executionId: scenario.id,
    network: "Mainnet",
    originRPC: "http://localhost:8545",
    liquidators: [],
    containerOutDir: "/tmp",
    hostOutDir: "/tmp",
    extraHeaderTag: "PREVIEW",
    notifications: telegram && {
      type: "telegram",
      token: telegram.token,
      alertsChannel: telegram.channel,
      notificationsChannel: telegram.channel,
    },
  });
  DI.set(DI.Config, config);
  DI.set(DI.SDK, sdk);

  const report = executionReport(state, fields);
  const notifier = config.notifications
    ? new Notifier(config.notifications)
    : undefined;
  // as in optimist, a failed run has no findings
  if (report.failure) {
    const { severe, md: message } = renderRunFailure(
      sdk,
      config,
      report.failure,
    );
    const source = md.build(message);
    console.log(
      `\n=== ${scenario.id} / run failure: severe: ${severe}, ${source.length} characters`,
    );
    console.log(source);
    await notifier?.notifyRunFailure(report.failure);
    return;
  }

  const analyzer = new ExecutionAnalyzer();
  report.findings = reportRoles(report).map((role, i) => {
    const findings = analyzer.checkRole(report, role);
    return {
      role,
      findings: i === 0 ? [...findings, ...executionFindings] : findings,
    };
  });

  const roles = scenario.roles ?? DEFAULT_ROLES;
  for (const roleFindings of report.findings) {
    if (!roles.includes(roleFindings.role)) {
      continue;
    }
    const { severe, md: message } = renderMessage(
      sdk,
      config,
      report,
      roleFindings,
    );
    const source = md.build(message);
    console.log(
      `\n=== ${scenario.id} / ${roleFindings.role}: ${roleFindings.findings.length} findings, severe: ${severe}, ${source.length} characters`,
    );
    console.log(source);
    if (roleFindings.role === "manual" && roleFindings.findings.length === 0) {
      console.log("(optimist does not send a manual message without findings)");
    }
    await notifier?.notify(report, roleFindings);
  }
}
