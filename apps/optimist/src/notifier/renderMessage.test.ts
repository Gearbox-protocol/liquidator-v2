import type {
  FailedAccountFinding,
  Finding,
  RoleFindings,
  TrackFailure,
  UnverifiedAccountFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import { md } from "@vlad-yakovlev/telegram-md";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  optimisticResult,
  stateAccounts,
  trackReport,
} from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { formatTokenAmount, formatUsd } from "./formatFinding";
import { getAccountDetails } from "./getAccountDetails";
import { type MessageConfig, renderMessage } from "./renderMessage";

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
  { trackId: "full", reason: "SafeTransferFailed in liquidateCreditAccount" },
  { trackId: "partial", reason: "not attempted" },
];

const TRACK_FAILED: Finding = {
  type: "track-failed",
  severe: true,
  trackId: "partial",
  reason: "anvil exited with code 137, 36 of 120 accounts attempted",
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
  /** Source with the escapes removed, split on blank lines */
  sections: string[];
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
  const sections = source.replace(/\\(.)/g, "$1").split("\n\n");
  return { severe, source, sections };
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
    const { severe, sections } = render({ role: "service", findings: [] });
    expect(severe).toBe(false);
    expect(sections[0]).toBe(
      "✅ [MAINNET] optimistic execution finished successfully",
    );
    expect(sections[1]).toMatch(
      /^• \*.+\* - \*TS Full\*: \d+\/\d+, \*TS Partial\*: \d+\/\d+\n/,
    );
    expect(sections[1].split("\n").at(-1)).toMatch(/: 0 accounts$/);
  });

  it("counts reported results even when the SDK lacks the manager", () => {
    const creditManager = "0x0000000000000000000000000000000000000001";
    const report = executionReport(STATE, {
      tracks: TRACKS,
      results: [{ ...optimisticResult(ACCOUNTS[0], "full"), creditManager }],
    });
    const { sections } = render({ role: "service", findings: [] }, report);
    expect(sections[1]).toContain(`*${creditManager}* - *TS Full*: 1/1`);
  });

  it("names confirmed failures in the title and leaves out the stats", () => {
    const cas = ACCOUNTS.slice(0, 3);
    const { severe, source, sections } = render({
      role: "service",
      findings: cas.map(ca => failed(ca)),
    });
    expect(severe).toBe(true);
    expect(sections[0]).toBe("❌ [MAINNET] 3 accounts cannot be liquidated");
    expect(sections[1]).toMatch(/^debt \$.+ · collateral \$.+$/);
    expect(listedAccounts(source, cas)).toHaveLength(3);
    expect(sections[2]).toMatch(/^• /);
    expect(source).not.toContain("TS Full*: ");
  });

  it("reports an inconclusive run", () => {
    const cas = ACCOUNTS.slice(0, 2);
    const { severe, sections } = render({
      role: "service",
      findings: [TRACK_FAILED, ...cas.map(unverified)],
    });
    expect(severe).toBe(true);
    expect(sections[0]).toBe(
      "❓ [MAINNET] run inconclusive: 2 accounts not verified",
    );
    expect(sections[1]).toMatch(/^debt /);
    expect(sections[2]).toBe(
      "• TS Partial: anvil exited with code 137, 36 of 120 accounts attempted",
    );
    expect(sections[3]).toMatch(/^Not verified:\n• /);
  });

  it("shows confirmed failures, run health and unverified accounts in that order", () => {
    const [confirmed, ...rest] = ACCOUNTS.slice(0, 3);
    const { sections } = render({
      role: "service",
      findings: [...rest.map(unverified), TRACK_FAILED, failed(confirmed)],
    });
    expect(sections[0]).toBe("❌ [MAINNET] 1 account cannot be liquidated");
    // totals cover the confirmed failures only
    const details = getAccountDetails(SDK, confirmed.creditAccount);
    if (!details) {
      throw new Error("fixture SDK lacks a fixture account");
    }
    const { debt, totalValueUsd } = details;
    expect(sections[1]).toBe(
      `debt ${formatUsd(debt.valueUsd ?? 0)} (${formatTokenAmount({ ...debt, valueUsd: null })}) · collateral ${formatUsd(totalValueUsd)}`,
    );
    expect(sections[2]).toContain(confirmed.creditAccount);
    expect(sections[3]).toMatch(/^• TS Partial: anvil exited/);
    expect(sections[4]).toMatch(/^Not verified:\n• /);
    for (const ca of rest) {
      expect(sections[4]).toContain(ca.creditAccount);
    }
  });

  it("puts other warnings under their own heading", () => {
    const { severe, sections } = render({
      role: "service",
      findings: [WARNING],
    });
    expect(severe).toBe(false);
    expect(sections[0]).toBe(
      "⚠️ [MAINNET] optimistic execution finished with some warnings",
    );
    expect(sections[1]).toMatch(
      /^Other warnings:\n⚠️ Liquidator \*0x185E.+\* of TS Full has no emergency permissions on /,
    );
    expect(sections).toHaveLength(3);
  });

  it("fits warnings before unverified accounts but displays them last", () => {
    const warnings = Array<Finding>(10).fill(WARNING);
    const { sections } = render({
      role: "service",
      findings: [
        ...stateAccounts(STATE).slice(0, 50).map(unverified),
        ...warnings,
        TRACK_FAILED,
      ],
    });
    expect(sections[2]).toMatch(/^• TS Partial:/);
    expect(sections[3]).toMatch(/^Not verified:\n• /);
    expect(sections[3]).toContain("more accounts");
    expect(sections[4]).toMatch(/^Other warnings:/);
    expect(sections[4].match(/⚠️ Liquidator/g)).toHaveLength(warnings.length);
  });

  it("tags the manual role and marks its failures as warnings", () => {
    const { severe, sections } = render({
      role: "manual",
      findings: [failed(ACCOUNTS[0], false)],
    });
    expect(severe).toBe(false);
    expect(sections[0]).toBe(
      "⚠️ [MAINNET][manual] 1 account cannot be liquidated",
    );
  });

  describe("fifty failed accounts", () => {
    // the fixture has fewer accounts with debt than that, the rest have none
    const cas = [
      ...ACCOUNTS,
      ...stateAccounts(STATE).filter(a => a.debt === 0n),
    ].slice(0, 50);
    const byDebt = [...cas].sort((a, b) => debtUsd(b) - debtUsd(a));

    it("keeps the same failed rows when every other section competes for space", () => {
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
      expect(mixed.sections[2]).toBe(onlyFailures.sections[2]);
      expect(mixed.sections.at(-1)).toContain("execution id:");
    });

    it("lists the largest debts first and ends with the overflow line", () => {
      expect(cas).toHaveLength(50);
      const { source, sections } = render({
        role: "service",
        findings: cas.map(ca => failed(ca)),
      });
      expect(sections[0]).toBe("❌ [MAINNET] 50 accounts cannot be liquidated");
      const listed = listedAccounts(source, cas);
      expect(listed.length).toBeGreaterThan(0);
      expect(listed.length).toBeLessThan(50);
      expect(listed).toEqual(byDebt.slice(0, listed.length));

      const dropped = byDebt.slice(listed.length);
      const droppedDebt = dropped.reduce((sum, ca) => sum + debtUsd(ca), 0);
      expect(sections[2].split("\n").at(-1)).toBe(
        `... and ${dropped.length} more accounts (${formatUsd(droppedDebt)} debt)`,
      );
    });

    it("totals every failed account, listed or not", () => {
      const { sections } = render({
        role: "service",
        findings: cas.map(ca => failed(ca)),
      });
      const details = cas.map(ca => getAccountDetails(SDK, ca.creditAccount));
      const debt = details.reduce((s, d) => s + (d?.debt.valueUsd ?? 0), 0);
      const collateral = details.reduce(
        (s, d) => s + (d?.totalValueUsd ?? 0),
        0,
      );
      expect(sections[1].startsWith(`debt ${formatUsd(debt)} (`)).toBe(true);
      expect(
        sections[1].endsWith(`) · collateral ${formatUsd(collateral)}`),
      ).toBe(true);
      for (const d of details) {
        expect(sections[1]).toContain(` ${d?.debt.token.symbol}`);
      }
    });
  });
});
