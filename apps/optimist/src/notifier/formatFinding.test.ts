import type {
  FailedAccountFinding,
  Finding,
  TrackReport,
  UnverifiedAccountFinding,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Token, TokenAmount } from "@gearbox-protocol/sdk/model";
import { type Markdown, md } from "@vlad-yakovlev/telegram-md";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import { debtAccounts, trackReport } from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { formatAccountRow, formatFinding } from "./formatFinding";
import { type AccountDetails, getAccountDetails } from "./getAccountDetails";

const SDK = loadFixtureSdk();
const [CA] = debtAccounts(loadFixtureState());

const TRACKS: TrackReport[] = [
  trackReport("full", { name: "TS Full" }),
  trackReport("partial", { name: "TS Partial" }),
];

const ACCOUNT: Address = "0x1234000000000000000000000000000000005678";
const BORROWER: Address = "0xb0aA000000000000000000000000000000000001";
const UNKNOWN_CM: Address = "0x000000000000000000000000000000000000dEaD";

/**
 * MarkdownV2 source with the escapes removed, so that expectations read as the message does
 */
function plain(m: Markdown): string {
  return md.build(m).replace(/\\(.)/g, "$1");
}

function token(symbol: string, decimals: number): Token {
  return {
    chainId: 1,
    address: "0x0000000000000000000000000000000000000001",
    symbol,
    name: symbol,
    decimals,
  };
}

function amount(
  symbol: string,
  decimals: number,
  units: number,
  valueUsd: number | null,
): TokenAmount {
  return {
    token: token(symbol, decimals),
    value: BigInt(units) * 10n ** BigInt(decimals),
    valueUsd,
  };
}

const URL = `https://app.gearbox.finance/explore/position/1/${BORROWER}/${ACCOUNT}`;

const DETAILS: AccountDetails = {
  positionUrl: URL,
  curatorName: "Chaos Labs",
  creditManagerName: "Trade USDC Tier 1",
  healthFactor: 1_030_000_000_000_000_000n,
  debt: amount("USDC", 6, 1_200_000, 1_200_000),
  collaterals: [
    amount("wstETH", 18, 310, 1_100_000),
    amount("USDC", 6, 52_000, 52_000),
    amount("WETH", 18, 1, 3_500),
    amount("DAI", 18, 10, 10),
  ],
  totalValueUsd: 1_155_510,
};

const FINDING: FailedAccountFinding = {
  type: "failed-account",
  severe: true,
  account: ACCOUNT,
  creditManager: UNKNOWN_CM,
  annotation: "paused",
  failures: [
    { trackId: "full", reason: "SafeTransferFailed in liquidateCreditAccount" },
    { trackId: "partial", reason: "not attempted" },
  ],
};

describe("formatAccountRow", () => {
  it("links the abbreviated address and shows state, collaterals and failures", () => {
    expect(plain(formatAccountRow(FINDING, DETAILS, TRACKS))).toBe(
      [
        `[0x1234...5678](${URL}) · Chaos Labs Trade USDC Tier 1`,
        "HF 1.03 · debt 1.2M USDC ($1.2M) · paused",
        "310 wstETH ($1.1M), 52K USDC ($52K), +2 more",
        "TS Full: SafeTransferFailed in liquidateCreditAccount",
        "TS Partial: not attempted",
      ].join("\n"),
    );
  });

  it("names the credit manager alone when the curator has no name", () => {
    const row = plain(
      formatAccountRow(FINDING, { ...DETAILS, curatorName: undefined }, TRACKS),
    );
    expect(row.split("\n")[0]).toBe(
      `[0x1234...5678](${URL}) · Trade USDC Tier 1`,
    );
  });

  it("shows an amount without a price without a dollar value", () => {
    const row = plain(
      formatAccountRow(
        { ...FINDING, annotation: undefined },
        {
          ...DETAILS,
          collaterals: [amount("wstETH", 18, 310, null)],
        },
        TRACKS,
      ),
    );
    expect(row.split("\n").slice(1, 3)).toEqual([
      "HF 1.03 · debt 1.2M USDC ($1.2M)",
      "310 wstETH",
    ]);
  });

  it("caps a failure reason at 80 characters", () => {
    const reason = `cant preview full liquidation: ${"x".repeat(100)}`;
    const row = plain(
      formatAccountRow(
        { ...FINDING, failures: [{ trackId: "full", reason }] },
        DETAILS,
        TRACKS,
      ),
    );
    const line = row.split("\n").at(-1) ?? "";
    expect(line).toBe(`TS Full: ${reason.slice(0, 79)}…`);
  });

  it("shows a failure without a track id as the reason alone", () => {
    const reason = "no liquidator has a strategy for this account";
    const row = plain(
      formatAccountRow({ ...FINDING, failures: [{ reason }] }, DETAILS, TRACKS),
    );
    expect(row.split("\n").at(-1)).toBe(reason);
  });

  it("shows the full address without a link when there are no details", () => {
    expect(plain(formatAccountRow(FINDING, undefined, TRACKS))).toBe(
      [
        `\`${ACCOUNT}\``,
        "TS Full: SafeTransferFailed in liquidateCreditAccount",
        "TS Partial: not attempted",
      ].join("\n"),
    );
  });
});

describe("formatFinding", () => {
  it.each(["failed-account", "unverified-account"] as const)(
    "renders %s as the account row of the SDK's details",
    type => {
      const finding: FailedAccountFinding | UnverifiedAccountFinding = {
        ...FINDING,
        type,
        account: CA.creditAccount,
        creditManager: CA.creditManager,
      };
      expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
        plain(
          formatAccountRow(
            finding,
            getAccountDetails(SDK, CA.creditAccount),
            TRACKS,
          ),
        ),
      );
    },
  );

  it("renders track-failed with the track name", () => {
    const finding: Finding = {
      type: "track-failed",
      severe: true,
      trackId: "partial",
      reason: "anvil exited with code 137, 36 of 120 accounts attempted",
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      "TS Partial: anvil exited with code 137, 36 of 120 accounts attempted",
    );
  });

  it("shows a track id that cannot be resolved as is", () => {
    const finding: Finding = {
      type: "track-failed",
      severe: true,
      trackId: "ghost",
      reason: "liquidator did not finish",
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      "ghost: liquidator did not finish",
    );
  });

  it("renders whitelist-unavailable", () => {
    const finding: Finding = {
      type: "whitelist-unavailable",
      severe: true,
      error: "Request failed with status code 503",
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      "Whitelist unavailable: Request failed with status code 503",
    );
  });

  it("renders market-checks-failed", () => {
    const finding: Finding = {
      type: "market-checks-failed",
      severe: true,
      accounts: 3,
      checks: ["midas-mf-one-liquidity", "other-check"],
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      "Market checks failed for 3 accounts: midas-mf-one-liquidity, other-check",
    );
  });

  it("renders missing-permissions with curator and credit manager names", () => {
    const liquidator: Address = "0x185E000000000000000000000000000000000001";
    const finding: Finding = {
      type: "missing-permissions",
      severe: false,
      trackId: "full",
      liquidator,
      creditManagers: [CA.creditManager, UNKNOWN_CM],
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      `Liquidator *${liquidator}* of TS Full has no emergency permissions on ${label(CA.creditManager)}, ${UNKNOWN_CM}`,
    );
  });

  it("renders liquidation-discount with curator and credit manager names", () => {
    const finding: Finding = {
      type: "liquidation-discount",
      severe: true,
      creditManager: CA.creditManager,
      liquidationDiscount: 9000,
      underlyingLT: 9500,
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      `Liquidation discount (9000) is less than underlying threshold (9500) credit manager ${label(CA.creditManager)} (\`${CA.creditManager}\`)`,
    );
  });

  it("shows a credit manager the SDK does not know as its address", () => {
    const finding: Finding = {
      type: "liquidation-discount",
      severe: true,
      creditManager: UNKNOWN_CM,
      liquidationDiscount: 9000,
      underlyingLT: 9500,
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      `Liquidation discount (9000) is less than underlying threshold (9500) credit manager ${UNKNOWN_CM} (\`${UNKNOWN_CM}\`)`,
    );
  });
});

/**
 * The label the notifier is expected to build, from the SDK's own names
 */
function label(creditManager: Address): string {
  const market = SDK.marketRegister.findByCreditManager(creditManager);
  const suite = SDK.marketRegister.findCreditManager(creditManager);
  return [market.curator.name, suite.name].filter(Boolean).join(" ");
}
