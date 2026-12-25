import type {
  ExecutionReport,
  Finding,
  MarketCheckResult,
  TrackRole,
} from "@gearbox-protocol/liquidator-v2-config";
import { AddressMap, AddressSet } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import { expectedAccounts } from "./expectedAccounts";
import type { AccountTracks } from "./getAccountTracks";

/**
 * Answer of one exemption for one account
 */
export type ExemptionStatus =
  /** There is a reason outside the liquidators, so the account does not have to be alerted */
  | "exempt"
  /** The exemption was consulted and does not apply to the account */
  | "not-exempt"
  /** The exemption could not be consulted for the account, so it may or may not apply */
  | "unknown";

/**
 * An exemption answers one question about one account:
 * is there a reason outside the liquidators why it does not have to be alerted?
 */
export interface Exemption {
  /**
   * The answer for one account
   */
  check: (account: AccountTracks) => ExemptionStatus;
  /**
   * Set when the exemption answers `unknown` for at least one account: builds the one finding
   * that says the exemption could not be consulted. It is a summary, not a list of causes;
   * the individual causes are in the optimist log and in the report.
   * `severe` is passed in because it depends on the role, which the exemption does not know
   */
  unavailable?: (severe: boolean) => Finding;
}

/**
 * Exempts accounts on the whitelist: by account, credit manager or an asset the account
 * holds at the fork block.
 *
 * Answers `unknown` for every account when `report.whitelistFailure` is set, and then
 * `unavailable` builds a `whitelist-unavailable` finding with that failure.
 *
 * No `anvilManagerApiURL` configured is not an error: there is no whitelist
 * and every account is `not-exempt`
 */
export function whitelistExemption(report: ExecutionReport): Exemption {
  const { whitelistFailure } = report;
  if (whitelistFailure) {
    return {
      check: () => "unknown",
      unavailable: severe => ({
        type: "whitelist-unavailable",
        severe,
        failure: whitelistFailure,
      }),
    };
  }
  const whitelist = new AddressSet(report.whitelist.map(e => e.address));
  const heldTokens = new AddressMap<Address[]>();
  for (const ca of expectedAccounts(report)) {
    heldTokens.upsert(
      ca.creditAccount,
      ca.tokens.filter(t => t.balance > 1n).map(t => t.token),
    );
  }
  return {
    check: ({ account, creditManager }) => {
      const whitelisted =
        whitelist.has(account) ||
        whitelist.has(creditManager) ||
        heldTokens.get(account)?.some(t => whitelist.has(t));
      return whitelisted ? "exempt" : "not-exempt";
    },
  };
}

/**
 * Exempts accounts that a market check found impossible to liquidate under current market conditions.
 *
 * Answers `unknown` for an account when one of its check results has `failure`
 * and none of them has `marketBlocked`. When that is the case for at least one account,
 * `unavailable` builds one `market-checks-failed` finding that counts the accounts
 * and names the checks.
 *
 * A network without market checks, or a check that ran and did not block the account,
 * is not an error: both give `not-exempt`
 */
export function marketCheckExemption(report: ExecutionReport): Exemption {
  const byAccount = new AddressMap<MarketCheckResult[]>();
  for (const c of report.marketChecks) {
    byAccount.upsert(c.account, [...(byAccount.get(c.account) ?? []), c]);
  }
  const statusOf = (checks: MarketCheckResult[] = []): ExemptionStatus => {
    if (checks.some(c => c.marketBlocked)) {
      return "exempt";
    }
    return checks.some(c => c.failure) ? "unknown" : "not-exempt";
  };

  const unknown = byAccount
    .values()
    .filter(checks => statusOf(checks) === "unknown");
  const failedChecks = new Set(
    unknown.flatMap(checks => checks.filter(c => c.failure).map(c => c.check)),
  );

  return {
    check: ({ account }) => statusOf(byAccount.get(account)),
    unavailable:
      unknown.length > 0
        ? severe => ({
            type: "market-checks-failed",
            severe,
            accounts: unknown.length,
            checks: [...failedChecks],
          })
        : undefined,
  };
}

/**
 * The exemptions a role applies: whitelist and market check for `service`, none for `manual`.
 * Wallet liquidations ignore both, as today
 */
export function roleExemptions(
  report: ExecutionReport,
  role: TrackRole,
): Exemption[] {
  switch (role) {
    case "service":
      return [whitelistExemption(report), marketCheckExemption(report)];
    case "manual":
      return [];
  }
}
