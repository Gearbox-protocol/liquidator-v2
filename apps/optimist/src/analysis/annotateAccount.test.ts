import type { TypedSDKState } from "@gearbox-protocol/liquidator-v2-config";
import { type CreditAccountData, WAD } from "@gearbox-protocol/sdk/onchain";
import { type Address, isAddressEqual } from "viem";
import { describe, expect, it } from "vitest";

import {
  debtAccounts,
  mustFind,
  stateAccounts,
} from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import type { TypedSDK } from "../types";
import { annotateAccount } from "./annotateAccount";

type MarketState = TypedSDKState["markets"][number];
type SuiteState = MarketState["creditManagers"][number];

const STATE = loadFixtureState();

function heldTokens(ca: CreditAccountData): CreditAccountData["tokens"] {
  return ca.tokens.filter(
    t => t.balance > 1n && !isAddressEqual(t.token, ca.underlying),
  );
}

function marketOf(state: TypedSDKState, creditManager: Address): MarketState {
  return mustFind(state.markets, m =>
    m.creditManagers.some(cm =>
      isAddressEqual(cm.creditManager.baseParams.addr, creditManager),
    ),
  );
}

function suiteOf(state: TypedSDKState, creditManager: Address): SuiteState {
  return mustFind(marketOf(state, creditManager).creditManagers, cm =>
    isAddressEqual(cm.creditManager.baseParams.addr, creditManager),
  );
}

// An account none of the rules applies to at the fork block: its suite is live,
// it is healthy, and it holds a collateral other than the underlying
const ACCOUNT = mustFind(debtAccounts(STATE), a => {
  const suite = suiteOf(STATE, a.creditManager);
  return (
    !suite.creditFacade.isPaused &&
    !marketOf(STATE, a.creditManager).pool.isPaused &&
    !suite.creditFacade.expirable &&
    suite.creditFacade.forbiddenTokensMask === 0n &&
    a.success &&
    a.healthFactor > WAD &&
    heldTokens(a).length > 0
  );
});
const HELD = heldTokens(ACCOUNT)[0];

type Condition = (state: TypedSDKState) => void;

function accountOf(state: TypedSDKState): CreditAccountData {
  return mustFind(stateAccounts(state), a =>
    isAddressEqual(a.creditAccount, ACCOUNT.creditAccount),
  );
}

const facadePaused: Condition = state => {
  suiteOf(state, ACCOUNT.creditManager).creditFacade.isPaused = true;
};

const poolPaused: Condition = state => {
  marketOf(state, ACCOUNT.creditManager).pool.isPaused = true;
};

const expired: Condition = state => {
  const facade = suiteOf(state, ACCOUNT.creditManager).creditFacade;
  facade.expirable = true;
  facade.expirationDate = Number(state.timestamp) - 1;
};

const badDebt: Condition = state => {
  accountOf(state).totalValue = 0n;
};

const forbidden: Condition = state => {
  suiteOf(state, ACCOUNT.creditManager).creditFacade.forbiddenTokensMask =
    HELD.mask;
};

function sdkAccount(sdk: TypedSDK): CreditAccountData {
  return mustFind(sdk.plugins.accounts.accounts, a =>
    isAddressEqual(a.creditAccount, ACCOUNT.creditAccount),
  );
}

function annotate(...conditions: Condition[]): string | undefined {
  const sdk = loadFixtureSdk(state => {
    for (const c of conditions) {
      c(state);
    }
  });
  return annotateAccount(sdk, sdkAccount(sdk));
}

describe("annotateAccount", () => {
  it("returns nothing when no rule applies", () => {
    expect(annotate()).toBeUndefined();
  });

  it.each<[string, Condition, string]>([
    ["paused facade", facadePaused, "paused"],
    ["paused pool", poolPaused, "paused"],
    ["expired credit manager", expired, "expired"],
    ["bad debt", badDebt, "bad debt"],
  ])("%s", (_, condition, expected) => {
    expect(annotate(condition)).toBe(expected);
  });

  it("names a forbidden token the account holds", () => {
    const sdk = loadFixtureSdk(forbidden);
    expect(annotateAccount(sdk, sdkAccount(sdk))).toBe(
      `forbidden token ${sdk.tokensMeta.symbol(HELD.token)}`,
    );
  });

  it("ignores a forbidden token the account holds only dust of", () => {
    const dust: Condition = state => {
      const token = mustFind(accountOf(state).tokens, t =>
        isAddressEqual(t.token, HELD.token),
      );
      token.balance = 1n;
    };
    expect(annotate(forbidden, dust)).toBeUndefined();
  });

  it("does not call an expirable credit manager expired before its date", () => {
    const notYet: Condition = state => {
      const facade = suiteOf(state, ACCOUNT.creditManager).creditFacade;
      facade.expirable = true;
      facade.expirationDate = Number(state.timestamp) + 86_400;
    };
    expect(annotate(notYet)).toBeUndefined();
  });

  it.each<[string, Condition[], string]>([
    ["paused and expired", [expired, facadePaused], "paused"],
    ["expired and bad debt", [badDebt, expired], "expired"],
    ["bad debt and forbidden token", [forbidden, badDebt], "bad debt"],
  ])("returns only the first hit: %s", (_, conditions, expected) => {
    expect(annotate(...conditions)).toBe(expected);
  });
});
