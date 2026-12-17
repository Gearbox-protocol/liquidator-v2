import type { TokenAmount } from "@gearbox-protocol/sdk/model";
import { isDust } from "@gearbox-protocol/sdk/onchain";
import { type Address, formatUnits, isAddressEqual } from "viem";

import type { TypedSDK } from "../types";
import { getPositionUrl } from "./getPositionUrl";

/**
 * What a message shows about an account besides the finding itself.
 * Looked up from the SDK when the message is rendered; never stored in the report
 */
export interface AccountDetails {
  /** Link to the account in the Gearbox app, from `getPositionUrl` */
  positionUrl: string;
  /** Name of the market's curator, `market.curator.name`. Absent when the market configurator is not a known curator */
  curatorName?: string;
  /** Credit manager name from the SDK */
  creditManagerName: string;
  /** Health factor on chain at the fork block, as the SDK reports it */
  healthFactor: bigint;
  /** Principal, accrued interest and fees, in the underlying token */
  debt: TokenAmount;
  /**
   * Balances that are not dust by the SDK's `isDust`, largest USD value first.
   * Tokens without a price are never dust and come last
   */
  collaterals: TokenAmount[];
  /** Total value of the account in dollars, as a float like `TokenAmount.valueUsd` */
  totalValueUsd: number;
}

/**
 * Returns undefined for an account the SDK does not have
 */
export function getAccountDetails(
  sdk: TypedSDK,
  account: Address,
): AccountDetails | undefined {
  const ca = sdk.plugins.accounts.accounts.find(a =>
    isAddressEqual(a.creditAccount, account),
  );
  if (!ca) {
    return undefined;
  }
  const market = sdk.marketRegister.findByCreditManager(ca.creditManager);
  const suite = sdk.marketRegister.findCreditManager(ca.creditManager);
  const { toTokenAmount } = market.priceOracle;
  const collaterals = ca.tokens
    .filter(
      ({ token, balance }) =>
        !isDust({ sdk, token, balance, creditManager: ca.creditManager }),
    )
    .map(t => toTokenAmount(t.token, t.balance))
    .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  return {
    positionUrl: getPositionUrl(sdk.chainId, ca.owner, ca.creditAccount),
    curatorName: market.curator.name,
    creditManagerName: suite.name,
    healthFactor: ca.healthFactor,
    debt: toTokenAmount(
      ca.underlying,
      ca.debt + ca.accruedInterest + ca.accruedFees,
    ),
    collaterals,
    // USD values of the compressor have 8 decimals
    totalValueUsd: Number(formatUnits(ca.totalValueUSD, 8)),
  };
}
