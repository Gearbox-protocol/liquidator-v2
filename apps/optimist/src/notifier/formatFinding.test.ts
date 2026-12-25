import {
  type FailedAccountFinding,
  type Finding,
  MAX_REASON_LENGTH,
  type TrackReport,
  type UnverifiedAccountFinding,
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
    {
      trackId: "full",
      reason: "Simulating liquidation: SafeTransferFailed",
      origin: "USDC.transfer: paused",
    },
    { trackId: "partial", reason: "not attempted" },
  ],
};

/**
 * The line of the row with debt and total value
 */
function valueLine(details: AccountDetails): string {
  return plain(formatAccountRow(FINDING, details, TRACKS)).split("\n")[2];
}

describe("formatAccountRow", () => {
  it("links the abbreviated address and shows state, value and failures", () => {
    expect(plain(formatAccountRow(FINDING, DETAILS, TRACKS))).toBe(
      [
        `[0x1234...5678](${URL}) · Chaos Labs Trade USDC Tier 1`,
        "HF 1.03 · paused",
        "Debt: $1.2M (1.2M USDC), Total Value: $1.16M (310 wstETH, 52K USDC + 2 more)",
        "TS Full: Simulating liquidation: SafeTransferFailed (origin: USDC.transfer: paused)",
        "TS Partial: not attempted",
      ].join("\n"),
    );
  });

  it("leaves the health factor alone without an annotation", () => {
    const row = plain(
      formatAccountRow({ ...FINDING, annotation: undefined }, DETAILS, TRACKS),
    );
    expect(row.split("\n")[1]).toBe("HF 1.03");
  });

  it("lists two collaterals without a remainder", () => {
    expect(
      valueLine({ ...DETAILS, collaterals: DETAILS.collaterals.slice(0, 2) }),
    ).toBe(
      "Debt: $1.2M (1.2M USDC), Total Value: $1.16M (310 wstETH, 52K USDC)",
    );
  });

  it("shows the total value alone without collaterals", () => {
    expect(valueLine({ ...DETAILS, collaterals: [] })).toBe(
      "Debt: $1.2M (1.2M USDC), Total Value: $1.16M",
    );
  });

  it("shows a total value below a cent as $0", () => {
    expect(
      valueLine({ ...DETAILS, collaterals: [], totalValueUsd: 0.00000099 }),
    ).toBe("Debt: $1.2M (1.2M USDC), Total Value: $0");
  });

  it("shows only the first two failures", () => {
    const failures = ["full", "partial", "deleverage", "loss_policy"].map(
      trackId => ({ trackId, reason: `${trackId} reverted` }),
    );
    const row = plain(
      formatAccountRow({ ...FINDING, failures }, DETAILS, TRACKS),
    );
    expect(row.split("\n").slice(3)).toEqual([
      "TS Full: full reverted",
      "TS Partial: partial reverted",
    ]);
  });

  it("names the credit manager alone when the curator has no name", () => {
    const row = plain(
      formatAccountRow(FINDING, { ...DETAILS, curatorName: undefined }, TRACKS),
    );
    expect(row.split("\n")[0]).toBe(
      `[0x1234...5678](${URL}) · Trade USDC Tier 1`,
    );
  });

  it("shows debt without a price as the token amount alone", () => {
    expect(
      valueLine({
        ...DETAILS,
        debt: amount("USDC", 6, 1_200_000, null),
        collaterals: [amount("wstETH", 18, 310, null)],
      }),
    ).toBe("Debt: 1.2M USDC, Total Value: $1.16M (310 wstETH)");
  });

  it("caps a failure reason at the shared limit", () => {
    const reason = `Full liquidation preview: ${"x".repeat(200)}`;
    const row = plain(
      formatAccountRow(
        { ...FINDING, failures: [{ trackId: "full", reason }] },
        DETAILS,
        TRACKS,
      ),
    );
    const line = row.split("\n").at(-1) ?? "";
    expect(line).toBe(`TS Full: ${reason.slice(0, MAX_REASON_LENGTH - 1)}…`);
  });

  it("cuts the reason before the origin of a revert", () => {
    const reason = `Simulating liquidation: ${"x".repeat(200)}`;
    const origin = "USDC.transfer: paused";
    const row = plain(
      formatAccountRow(
        { ...FINDING, failures: [{ trackId: "full", reason, origin }] },
        DETAILS,
        TRACKS,
      ),
    );
    const line = (row.split("\n").at(-1) ?? "").slice("TS Full: ".length);
    expect(line).toHaveLength(MAX_REASON_LENGTH);
    expect(line.startsWith("Simulating liquidation: x")).toBe(true);
    expect(line.endsWith(`… (origin: ${origin})`)).toBe(true);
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
        "TS Full: Simulating liquidation: SafeTransferFailed (origin: USDC.transfer: paused)",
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

  it("renders track-failed with the display name", () => {
    const finding: Finding = {
      type: "track-failed",
      severe: true,
      trackId: "partial",
      reason: "Anvil exited with code 137, 36 of 120 accounts attempted",
    };
    expect(plain(formatFinding(finding, SDK, TRACKS))).toBe(
      "TS Partial: Anvil exited with code 137, 36 of 120 accounts attempted",
    );
  });

  it("names an id that cannot be resolved as an unknown liquidation mode", () => {
    const finding: Finding = {
      type: "track-failed",
      severe: true,
      trackId: "ghost_track",
      reason: "Liquidator did not finish",
    };
    const text = plain(formatFinding(finding, SDK, TRACKS));
    expect(text).toBe("Unknown liquidation mode: Liquidator did not finish");
    expect(text).not.toMatch(/\btracks?\b/i);
  });

  it.each([
    "Failed to start the Anvil container: failed to pull docker image ghcr.io/foundry-rs/foundry:stable: toomanyrequests",
    "Anvil fork is not ready: timed out while trying to get chain id",
    "Timed out waiting for confirmation of zeroing collateral LTs",
    "Failed to mint the degen NFT: transaction reverted",
    "Failed to override the weETH loss-policy price feed on the fork: RPC request timed out",
    "Failed to scan credit accounts: RPC request timed out (liquidator exited with code 1), 0 of 12 accounts attempted",
    "Liquidator produced no results file",
    "Invalid liquidator output on line 4",
    "Liquidator did not finish",
  ])(
    "renders the setup or exit failure '%s' without internal terms",
    reason => {
      const finding: Finding = {
        type: "track-failed",
        severe: true,
        trackId: "full",
        reason,
      };
      const text = plain(formatFinding(finding, SDK, TRACKS));
      expect(text).toBe(`TS Full: ${reason}`);
      expect(text).not.toMatch(/\btracks?\b/i);
    },
  );

  it("renders whitelist-unavailable", () => {
    const finding: Finding = {
      type: "whitelist-unavailable",
      severe: true,
      failure: { message: "Request failed with status code 503" },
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
