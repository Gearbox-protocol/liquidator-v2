import {
  type CreditAccountData,
  type CreditSuite,
  PERCENTAGE_FACTOR,
} from "@gearbox-protocol/sdk/onchain";

import type { TypedSDK } from "../types";

/**
 * Returns the annotation, or undefined when the rule does not apply
 */
export type AnnotationRule = (
  account: CreditAccountData,
  suite: CreditSuite,
) => string | undefined;

/**
 * Facade or pool is paused, only emergency liquidators can act
 */
const paused: AnnotationRule = (_, suite) =>
  suite.isPaused ? "paused" : undefined;

/**
 * Credit manager is past its expiration date
 */
const expired: AnnotationRule = (_, suite) =>
  suite.isExpired ? "expired" : undefined;

/**
 * Total value, minus the liquidator's discount, is below the debt.
 * The facade then treats the liquidation as a loss, which the loss policy has to allow
 * @see https://github.com/Gearbox-protocol/core-v3/blob/5144d61af7d117f86d3fa9b4e2aa05535e2e5433/contracts/credit/CreditFacadeV3.sol#L986-L990
 */
const badDebt: AnnotationRule = (account, suite) => {
  // Totals are not filled when the compressor could not compute them
  if (!account.success) {
    return undefined;
  }
  const { liquidationDiscount } = suite.liquidationFees();
  const hasBadDebt =
    account.totalValue * BigInt(liquidationDiscount) <
    (account.debt + account.accruedInterest) * PERCENTAGE_FACTOR;
  return hasBadDebt ? "bad debt" : undefined;
};

/**
 * The account holds a token the facade forbids
 */
const forbiddenToken: AnnotationRule = (account, suite) => {
  const held = account.tokens.find(
    t => t.balance > 1n && suite.isForbidden(t.token),
  );
  if (!held) {
    return undefined;
  }
  const symbol = suite.sdk.tokensMeta.getToken(held.token)?.symbol;
  return `forbidden token ${symbol ?? held.token}`;
};

/**
 * Ordered by how much the fact explains a failed liquidation. Only the first hit is shown
 */
const ANNOTATION_RULES: AnnotationRule[] = [
  paused,
  expired,
  badDebt,
  forbiddenToken,
];

/**
 * The single most relevant fact about the account's market, or undefined when none applies
 */
export function annotateAccount(
  sdk: TypedSDK,
  account: CreditAccountData,
): string | undefined {
  const suite = sdk.marketRegister.findCreditManager(account.creditManager);
  for (const rule of ANNOTATION_RULES) {
    const annotation = rule(account, suite);
    if (annotation) {
      return annotation;
    }
  }
  return undefined;
}
