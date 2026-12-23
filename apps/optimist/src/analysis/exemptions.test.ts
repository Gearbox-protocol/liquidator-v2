import type {
  ExecutionReport,
  WhitelistEntry,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  executionReport,
  marketCheck,
  mustFind,
} from "../test-utils/reportFixtures";
import { loadFixtureState } from "../test-utils/sdkFixture";
import {
  marketCheckExemption,
  roleExemptions,
  whitelistExemption,
} from "./exemptions";
import type { AccountTracks } from "./getAccountTracks";

function heldTokens(ca: CreditAccountData): Address[] {
  return ca.tokens.filter(t => t.balance > 1n).map(t => t.token);
}

const STATE = loadFixtureState();
const ACCOUNTS = debtAccounts(STATE);
const ACCOUNT = mustFind(ACCOUNTS, a => heldTokens(a).length > 0);
const HELD = heldTokens(ACCOUNT)[0];
// A token the account does not hold at the fork block
const NOT_HELD = mustFind(
  ACCOUNTS.flatMap(heldTokens),
  t => !heldTokens(ACCOUNT).includes(t),
);

/**
 * The account with no track results
 */
function accountTracks(ca: CreditAccountData): AccountTracks {
  return {
    account: ca.creditAccount,
    creditManager: ca.creditManager,
    tracks: [],
  };
}

function withWhitelist(...addresses: Address[]): ExecutionReport {
  return executionReport(STATE, {
    whitelist: addresses.map(
      (address): WhitelistEntry => ({ address, reason: "test" }),
    ),
  });
}

describe("whitelistExemption", () => {
  it.each([
    ["account", ACCOUNT.creditAccount],
    ["credit manager", ACCOUNT.creditManager],
    ["held asset", HELD],
  ])("exempts an account whose %s is whitelisted", (_, address) => {
    const exemption = whitelistExemption(withWhitelist(address));
    expect(exemption.check(accountTracks(ACCOUNT))).toBe("exempt");
    expect(exemption.unavailable).toBeUndefined();
  });

  it("does not exempt an account by an asset it does not hold", () => {
    const exemption = whitelistExemption(withWhitelist(NOT_HELD));
    expect(exemption.check(accountTracks(ACCOUNT))).toBe("not-exempt");
  });

  it("does not exempt an account that is not on the whitelist", () => {
    const other = mustFind(
      ACCOUNTS,
      a =>
        a.creditManager !== ACCOUNT.creditManager &&
        !heldTokens(a).includes(HELD),
    );
    const exemption = whitelistExemption(
      withWhitelist(ACCOUNT.creditAccount, ACCOUNT.creditManager, HELD),
    );
    expect(exemption.check(accountTracks(other))).toBe("not-exempt");
  });

  it("does not exempt anything when there is no whitelist", () => {
    const exemption = whitelistExemption(withWhitelist());
    for (const ca of ACCOUNTS) {
      expect(exemption.check(accountTracks(ca))).toBe("not-exempt");
    }
    expect(exemption.unavailable).toBeUndefined();
  });

  it("cannot be consulted when the whitelist failed to load", () => {
    const exemption = whitelistExemption(
      executionReport(STATE, {
        whitelist: [],
        whitelistFailure: { message: "Request failed with status code 503" },
      }),
    );
    expect(exemption.check(accountTracks(ACCOUNT))).toBe("unknown");
    expect(exemption.unavailable?.(true)).toEqual({
      type: "whitelist-unavailable",
      severe: true,
      failure: { message: "Request failed with status code 503" },
    });
  });
});

describe("marketCheckExemption", () => {
  const [first, second, third] = ACCOUNTS;

  it("exempts a market-blocked account", () => {
    const exemption = marketCheckExemption(
      executionReport(STATE, {
        marketChecks: [marketCheck(first.creditAccount, "blocked")],
      }),
    );
    expect(exemption.check(accountTracks(first))).toBe("exempt");
    expect(exemption.unavailable).toBeUndefined();
  });

  it("does not exempt an account the check passed or did not cover", () => {
    const exemption = marketCheckExemption(
      executionReport(STATE, {
        marketChecks: [marketCheck(first.creditAccount, "passed")],
      }),
    );
    expect(exemption.check(accountTracks(first))).toBe("not-exempt");
    expect(exemption.check(accountTracks(second))).toBe("not-exempt");
    expect(exemption.unavailable).toBeUndefined();
  });

  it("cannot be consulted for an account whose check threw", () => {
    const exemption = marketCheckExemption(
      executionReport(STATE, {
        marketChecks: [
          marketCheck(first.creditAccount, "threw", "check-a"),
          marketCheck(second.creditAccount, "threw", "check-b"),
          marketCheck(second.creditAccount, "threw", "check-a"),
          marketCheck(third.creditAccount, "passed", "check-c"),
        ],
      }),
    );
    expect(exemption.check(accountTracks(first))).toBe("unknown");
    expect(exemption.check(accountTracks(second))).toBe("unknown");
    expect(exemption.check(accountTracks(third))).toBe("not-exempt");
    expect(exemption.unavailable?.(false)).toEqual({
      type: "market-checks-failed",
      severe: false,
      accounts: 2,
      checks: ["check-a", "check-b"],
    });
  });

  it("exempts an account blocked by one check while another threw", () => {
    const exemption = marketCheckExemption(
      executionReport(STATE, {
        marketChecks: [
          marketCheck(first.creditAccount, "threw", "check-a"),
          marketCheck(first.creditAccount, "blocked", "check-b"),
        ],
      }),
    );
    expect(exemption.check(accountTracks(first))).toBe("exempt");
    expect(exemption.unavailable).toBeUndefined();
  });
});

describe("roleExemptions", () => {
  it("applies the whitelist and market checks to the service role only", () => {
    const report = executionReport(STATE, {
      whitelist: [{ address: ACCOUNT.creditAccount, reason: "test" }],
    });
    const service = roleExemptions(report, "service");
    expect(service).toHaveLength(2);
    expect(service.map(e => e.check(accountTracks(ACCOUNT)))).toEqual([
      "exempt",
      "not-exempt",
    ]);
    expect(roleExemptions(report, "manual")).toEqual([]);
  });
});
