import { type CreditAccountData, isDust } from "@gearbox-protocol/sdk/onchain";
import { type Address, isAddressEqual } from "viem";
import { describe, expect, it } from "vitest";

import { mustFind, stateAccounts } from "../test-utils/reportFixtures";
import { loadFixtureSdk, loadFixtureState } from "../test-utils/sdkFixture";
import { type AccountDetails, getAccountDetails } from "./getAccountDetails";
import { getPositionUrl } from "./getPositionUrl";

const SDK = loadFixtureSdk();
const ACCOUNTS = stateAccounts(loadFixtureState());

function dust(account: CreditAccountData): CreditAccountData["tokens"] {
  return account.tokens.filter(({ token, balance }) =>
    isDust({ sdk: SDK, token, balance, creditManager: account.creditManager }),
  );
}

/**
 * An account that holds at least two non-dust tokens, so that the order matters
 */
const ACCOUNT = mustFind(ACCOUNTS, a => a.tokens.length - dust(a).length >= 2);

function mustGetDetails(
  sdk = SDK,
  account: CreditAccountData = ACCOUNT,
): AccountDetails {
  const details = getAccountDetails(sdk, account.creditAccount);
  if (!details) {
    throw new Error(`no details for ${account.creditAccount}`);
  }
  return details;
}

describe("getAccountDetails", () => {
  it("names the account's market curator and credit manager", () => {
    const details = mustGetDetails();
    const market = SDK.marketRegister.findByCreditManager(
      ACCOUNT.creditManager,
    );
    const suite = SDK.marketRegister.findCreditManager(ACCOUNT.creditManager);
    expect(details.curatorName).toBe(market.curator.name);
    expect(details.creditManagerName).toBe(suite.name);
  });

  it("links to the position of the account's owner", () => {
    expect(mustGetDetails().positionUrl).toBe(
      getPositionUrl(SDK.chainId, ACCOUNT.owner, ACCOUNT.creditAccount),
    );
  });

  it("gives the total debt in the credit manager's underlying", () => {
    const { debt, healthFactor } = mustGetDetails();
    const suite = SDK.marketRegister.findCreditManager(ACCOUNT.creditManager);
    expect(
      isAddressEqual(debt.token.address, suite.creditManager.underlying),
    ).toBe(true);
    expect(debt.value).toBe(
      ACCOUNT.debt + ACCOUNT.accruedInterest + ACCOUNT.accruedFees,
    );
    expect(healthFactor).toBe(ACCOUNT.healthFactor);
  });

  it("sorts collaterals by dollar value, largest first", () => {
    const { collaterals } = mustGetDetails();
    expect(collaterals).toHaveLength(
      ACCOUNT.tokens.length - dust(ACCOUNT).length,
    );
    const values = collaterals.map(c => c.valueUsd ?? 0);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });

  it("leaves out a balance worth less than $10", () => {
    const account = mustFind(ACCOUNTS, a => dust(a).some(t => t.balance > 1n));
    const small = mustFind(dust(account), t => t.balance > 1n);
    const { collaterals } = mustGetDetails(SDK, account);
    expect(
      collaterals.some(c => isAddressEqual(c.token.address, small.token)),
    ).toBe(false);
    expect(collaterals.every(c => (c.valueUsd ?? Infinity) >= 10)).toBe(true);
  });

  it("puts a token without a price last", () => {
    const [top] = mustGetDetails().collaterals;
    const unpriced = top.token.address;
    const sdk = loadFixtureSdk(state => {
      for (const m of state.markets) {
        m.priceOracle.priceFeedMap = m.priceOracle.priceFeedMap.filter(
          f => !isAddressEqual(f.token, unpriced),
        );
      }
    });
    const { collaterals } = mustGetDetails(sdk);
    const last = collaterals[collaterals.length - 1];
    expect(isAddressEqual(last.token.address, unpriced)).toBe(true);
    expect(last.valueUsd).toBeNull();
  });

  it("returns undefined for an account the SDK does not have", () => {
    const unknown: Address = "0x000000000000000000000000000000000000dEaD";
    expect(getAccountDetails(SDK, unknown)).toBeUndefined();
  });
});
