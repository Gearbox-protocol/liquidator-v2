import {
  type FailedAccountFinding,
  type Finding,
  MAX_REASON_LENGTH,
  type RoleFindings,
  type TrackFailure,
  type UnverifiedAccountFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import { md } from "@vlad-yakovlev/telegram-md";
import { describe, expect, it } from "vitest";
import { trackFailure } from "../analysis/trackFailure";
import {
  debtAccounts,
  executionReport,
  mustFind,
  optimisticResult,
  stateAccounts,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { formatTokenAmount, formatUsd } from "./formatFinding";
import { getAccountDetails } from "./getAccountDetails";
import {
  type MessageConfig,
  renderMessage,
  renderRunFailure,
} from "./renderMessage";

const SDK = loadFixtureSdk();
const STATE = loadFixtureState();
const ACCOUNTS = debtAccounts(STATE);

const TRACKS = [
  trackReport("full", { name: "TS Full" }),
  trackReport("partial", { name: "TS Partial" }),
];

const REPORT = executionReport(STATE, {
  tracks: TRACKS,
  results: ACCOUNTS.slice(0, 5).flatMap(ca => [
    optimisticResult(ca, "full"),
    optimisticResult(ca, "partial"),
  ]),
});

const FAILURES: TrackFailure[] = [
  {
    trackId: "full",
    reason: "Simulating liquidation: SafeTransferFailed",
    origin: "USDC.transfer: paused",
  },
  { trackId: "partial", reason: "not attempted" },
];

const TRACK_FAILED: Finding = {
  type: "track-failed",
  severe: true,
  trackId: "partial",
  reason: "Anvil exited with code 137, 36 of 120 accounts attempted",
};

const WARNING: Finding = {
  type: "missing-permissions",
  severe: false,
  trackId: "full",
  liquidator: "0x185E000000000000000000000000000000000001",
  creditManagers: [ACCOUNTS[0].creditManager],
};

const CONFIG: MessageConfig = { executionId: "abc", network: "Mainnet" };

function failed(ca: CreditAccountData, severe = true): FailedAccountFinding {
  return {
    type: "failed-account",
    severe,
    account: ca.creditAccount,
    creditManager: ca.creditManager,
    failures: FAILURES,
  };
}

function unverified(ca: CreditAccountData): UnverifiedAccountFinding {
  return { ...failed(ca), type: "unverified-account" };
}

interface Rendered {
  severe: boolean;
  /** MarkdownV2 source, as sent to Telegram */
  source: string;
  /** Source with the escapes removed, split on blank lines: title, totals, each account, each section, footer */
  blocks: string[];
}

function render(roleFindings: RoleFindings, report = REPORT): Rendered {
  const { severe, md: message } = renderMessage(
    SDK,
    CONFIG,
    report,
    roleFindings,
  );
  const source = md.build(message);
  expect(source.length).toBeLessThanOrEqual(4000);
  expect(source).not.toContain("\n\n\n");
  const blocks = source.replace(/\\(.)/g, "$1").split("\n\n");
  expect(blocks.at(-1)).toMatch(/^block: /);
  return { severe, source, blocks };
}

function block(blocks: string[], prefix: string): string {
  return mustFind(blocks, b => b.startsWith(prefix));
}

function accountBlocks(blocks: string[]): string[] {
  return blocks.filter(b => b.startsWith("• ["));
}

/**
 * Accounts in the order their rows appear in the message
 */
function listedAccounts(
  source: string,
  candidates: CreditAccountData[],
): CreditAccountData[] {
  return candidates
    .filter(ca => source.includes(ca.creditAccount))
    .sort(
      (a, b) =>
        source.indexOf(a.creditAccount) - source.indexOf(b.creditAccount),
    );
}

function debtUsd(ca: CreditAccountData): number {
  return getAccountDetails(SDK, ca.creditAccount)?.debt.valueUsd ?? 0;
}

describe("renderMessage", () => {
  it("sends the success message with per-manager stats", () => {
    const { severe, blocks } = render({ role: "service", findings: [] });
    expect(severe).toBe(false);
    expect(blocks[0]).toBe(
      "✅ [MAINNET] optimistic execution finished successfully",
    );
    expect(blocks[1]).toMatch(
      /^• \*.+\* - \*TS Full\*: \d+\/\d+, \*TS Partial\*: \d+\/\d+\n/,
    );
    expect(blocks[1].split("\n").at(-1)).toMatch(/: 0 accounts$/);
    expect(blocks).toHaveLength(3);
  });

  it("counts reported results even when the SDK lacks the manager", () => {
    const creditManager = "0x0000000000000000000000000000000000000001";
    const report = executionReport(STATE, {
      tracks: TRACKS,
      results: [{ ...optimisticResult(ACCOUNTS[0], "full"), creditManager }],
    });
    const { blocks } = render({ role: "service", findings: [] }, report);
    expect(blocks[1]).toContain(`*${creditManager}* - *TS Full*: 1/1`);
  });

  it("names confirmed failures in the title and leaves out the stats", () => {
    const cas = ACCOUNTS.slice(0, 3);
    const { severe, source, blocks } = render({
      role: "service",
      findings: cas.map(ca => failed(ca)),
    });
    expect(severe).toBe(true);
    expect(blocks[0]).toBe("❌ [MAINNET] 3 accounts cannot be liquidated");
    expect(blocks[1]).toMatch(/^Debt: \$.+ \(.+\), Total Value: \$.+$/);
    expect(listedAccounts(source, cas)).toHaveLength(3);
    expect(source).not.toContain("TS Full*: ");
  });

  it("separates account entries with blank lines", () => {
    const cas = ACCOUNTS.slice(0, 3);
    const { blocks } = render({
      role: "service",
      findings: cas.map(ca => failed(ca)),
    });
    const accounts = blocks.slice(2, -1);
    expect(accounts).toHaveLength(3);
    for (const [i, entry] of accounts.entries()) {
      expect(entry).toMatch(/^• \[/);
      expect(listedAccounts(entry, cas)).toHaveLength(1);
      expect(entry.split("\n")[2]).toMatch(/^ {2}Debt: /);
      expect(i).toBeLessThan(3);
    }
  });

  it("reports an inconclusive run", () => {
    const cas = ACCOUNTS.slice(0, 2);
    const { severe, blocks } = render({
      role: "service",
      findings: [TRACK_FAILED, ...cas.map(unverified)],
    });
    expect(severe).toBe(true);
    expect(blocks[0]).toBe(
      "❓ [MAINNET] run inconclusive: 2 accounts not verified",
    );
    expect(blocks[1]).toMatch(/^Debt: /);
    expect(blocks[2]).toBe(
      "Run problems:\n• TS Partial: Anvil exited with code 137, 36 of 120 accounts attempted",
    );
    expect(blocks[3]).toBe("Not verified:");
    expect(accountBlocks(blocks)).toHaveLength(2);
  });

  it("shows confirmed failures, run problems and unverified accounts in that order", () => {
    const [confirmed, ...rest] = ACCOUNTS.slice(0, 3);
    const { blocks } = render({
      role: "service",
      findings: [...rest.map(unverified), TRACK_FAILED, failed(confirmed)],
    });
    expect(blocks[0]).toBe("❌ [MAINNET] 1 account cannot be liquidated");
    // totals cover the confirmed failures only
    const details = getAccountDetails(SDK, confirmed.creditAccount);
    if (!details) {
      throw new Error("fixture SDK lacks a fixture account");
    }
    const { debt, totalValueUsd } = details;
    expect(blocks[1]).toBe(
      `Debt: ${formatUsd(debt.valueUsd ?? 0)} (${formatTokenAmount(debt)}), Total Value: ${formatUsd(totalValueUsd)}`,
    );
    expect(blocks[2]).toContain(confirmed.creditAccount);
    expect(blocks[3]).toMatch(/^Run problems:\n• TS Partial: Anvil exited/);
    expect(blocks[4]).toBe("Not verified:");
    for (const [i, ca] of rest.entries()) {
      expect(blocks[5 + i]).toContain(ca.creditAccount);
    }
  });

  it("puts other warnings under their own heading", () => {
    const { severe, blocks } = render({
      role: "service",
      findings: [WARNING],
    });
    expect(severe).toBe(false);
    expect(blocks[0]).toBe(
      "⚠️ [MAINNET] optimistic execution finished with some warnings",
    );
    expect(blocks[1]).toMatch(
      /^Other warnings:\n⚠️ Liquidator \*0x185E.+\* of TS Full has no emergency permissions on /,
    );
    expect(blocks).toHaveLength(3);
  });

  it("fits warnings before unverified accounts but displays them last", () => {
    const warnings = Array<Finding>(10).fill(WARNING);
    const { blocks } = render({
      role: "service",
      findings: [
        ...stateAccounts(STATE).slice(0, 50).map(unverified),
        ...warnings,
        TRACK_FAILED,
      ],
    });
    expect(blocks[2]).toMatch(/^Run problems:\n• TS Partial:/);
    expect(blocks[3]).toBe("Not verified:");
    expect(accountBlocks(blocks).length).toBeGreaterThan(0);
    expect(blocks.at(-3)).toMatch(
      /^\.\.\. and \d+ more accounts \(\$.+ debt\)$/,
    );
    expect(blocks.at(-2)).toMatch(/^Other warnings:/);
    expect(blocks.at(-2)?.match(/⚠️ Liquidator/g)).toHaveLength(warnings.length);
  });

  it("names the rows an overflow line stands for", () => {
    const { blocks } = render({
      role: "service",
      findings: Array<Finding>(100).fill(TRACK_FAILED),
    });
    const runProblems = block(blocks, "Run problems:").split("\n");
    expect(runProblems.length).toBeGreaterThan(2);
    expect(runProblems.at(-1)).toMatch(/^\.\.\. and \d+ more run problems$/);
  });

  it("shows liquidator setup and exit failures without internal terms", () => {
    const tracks = [
      trackReport("full", {
        name: "TS Full",
        failure: {
          message:
            "Timed out waiting for confirmation of zeroing collateral LTs",
        },
        finished: false,
      }),
      trackReport("partial", {
        name: "TS Partial",
        queued: [ACCOUNTS[0].creditAccount],
        liquidatorFailure: {
          message: "Failed to scan credit accounts: RPC request timed out",
        },
        liquidator: { exitCode: 1, oomKilled: false, finishedAt: new Date(0) },
        finished: false,
      }),
    ];
    const report = executionReport(STATE, { tracks });
    const findings: Finding[] = [
      ...tracks.map(
        (t): Finding => ({
          type: "track-failed",
          severe: true,
          trackId: t.id,
          reason: trackFailure(report, t) ?? "",
        }),
      ),
      { ...TRACK_FAILED, trackId: "orphan_track" },
      unverified(ACCOUNTS[0]),
    ];
    const { blocks } = render({ role: "service", findings }, report);
    expect(block(blocks, "Run problems:")).toBe(
      [
        "Run problems:",
        "• TS Full: Timed out waiting for confirmation of zeroing collateral LTs",
        "• TS Partial: Failed to scan credit accounts: RPC request timed out (liquidator exited with code 1), 0 of 1 accounts attempted",
        "• Unknown liquidation mode: Anvil exited with code 137, 36 of 120 accounts attempted",
      ].join("\n"),
    );
    // link targets are not visible
    const visible = blocks.join("\n").replace(/\]\([^)]*\)/g, "]");
    expect(visible).not.toMatch(/\btracks?\b/i);
  });

  it("tags the manual role and marks its failures as warnings", () => {
    const { severe, blocks } = render({
      role: "manual",
      findings: [failed(ACCOUNTS[0], false)],
    });
    expect(severe).toBe(false);
    expect(blocks[0]).toBe(
      "⚠️ [MAINNET][manual] 1 account cannot be liquidated",
    );
  });

  describe("run failure", () => {
    function renderFailure(message: string): Rendered {
      const { severe, md: rendered } = renderRunFailure(SDK, CONFIG, {
        message,
      });
      const source = md.build(rendered);
      return {
        severe,
        source,
        blocks: source.replace(/\\(.)/g, "$1").split("\n\n"),
      };
    }

    it("is one severe line with the usual footer", () => {
      const { severe, blocks } = renderFailure("Timed out after 1h");
      const routine = render({ role: "service", findings: [] });
      expect(severe).toBe(true);
      expect(blocks).toEqual([
        "❌ [MAINNET] Run failed: Timed out after 1h",
        routine.blocks.at(-1),
      ]);
    });

    it("cuts a long reason to the message budget", () => {
      const reason = `Failed to scan credit accounts: ${"x".repeat(300)}`;
      const { blocks } = renderFailure(reason);
      expect(blocks[0]).toBe(
        `❌ [MAINNET] Run failed: ${reason.slice(0, MAX_REASON_LENGTH - 1)}…`,
      );
    });
  });

  describe("fifty failed accounts", () => {
    // the fixture has fewer accounts with debt than that, the rest have none
    const cas = [
      ...ACCOUNTS,
      ...stateAccounts(STATE).filter(a => a.debt === 0n),
    ].slice(0, 50);
    const byDebt = [...cas].sort((a, b) => debtUsd(b) - debtUsd(a));

    it("collapses every other section to one line instead of dropping it", () => {
      const failures = cas.map(ca => failed(ca));
      const onlyFailures = render({ role: "service", findings: failures });
      const mixed = render({
        role: "service",
        findings: [
          ...Array<Finding>(50).fill(TRACK_FAILED),
          ...Array<Finding>(50).fill(WARNING),
          ...stateAccounts(STATE).slice(50, 60).map(unverified),
          ...failures,
        ],
      });
      expect(mixed.blocks.slice(-4, -1)).toEqual([
        // a row fits when the failed accounts leave enough space after their last row
        expect.stringMatching(
          /^Run problems:( 50, see report|\n[\s\S]+\n\.\.\. and \d+ more run problems)$/,
        ),
        expect.stringMatching(
          /^Not verified: 10 accounts \(\$.+ debt\), see report$/,
        ),
        "Other warnings: 50, see report",
      ]);
      // the collapsed lines take space from the failed accounts, at most one row of it
      const all = listedAccounts(onlyFailures.source, cas);
      const kept = listedAccounts(mixed.source, cas);
      expect(kept).toEqual(all.slice(0, kept.length));
      expect(kept.length).toBeGreaterThanOrEqual(all.length - 1);
    });

    it("lists the largest debts first and ends with the overflow line", () => {
      expect(cas).toHaveLength(50);
      const { source, blocks } = render({
        role: "service",
        findings: cas.map(ca => failed(ca)),
      });
      expect(blocks[0]).toBe("❌ [MAINNET] 50 accounts cannot be liquidated");
      const listed = listedAccounts(source, cas);
      expect(listed.length).toBeGreaterThan(0);
      expect(listed.length).toBeLessThan(50);
      expect(listed).toEqual(byDebt.slice(0, listed.length));

      const dropped = byDebt.slice(listed.length);
      const droppedDebt = dropped.reduce((sum, ca) => sum + debtUsd(ca), 0);
      expect(blocks.at(-2)).toBe(
        `... and ${dropped.length} more accounts (${formatUsd(droppedDebt)} debt)`,
      );
    });

    it("totals every failed account, listed or not", () => {
      const { blocks } = render({
        role: "service",
        findings: cas.map(ca => failed(ca)),
      });
      const details = cas.map(ca => getAccountDetails(SDK, ca.creditAccount));
      const debt = details.reduce((s, d) => s + (d?.debt.valueUsd ?? 0), 0);
      const collateral = details.reduce(
        (s, d) => s + (d?.totalValueUsd ?? 0),
        0,
      );
      expect(blocks[1].startsWith(`Debt: ${formatUsd(debt)} (`)).toBe(true);
      expect(
        blocks[1].endsWith(`), Total Value: ${formatUsd(collateral)}`),
      ).toBe(true);
      for (const d of details) {
        expect(blocks[1]).toContain(` ${d?.debt.token.symbol}`);
      }
    });
  });
});
