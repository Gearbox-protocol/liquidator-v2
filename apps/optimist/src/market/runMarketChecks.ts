import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { MarketCheckResult } from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressSet,
  type CreditAccountData,
} from "@gearbox-protocol/sdk/onchain";
import type { Logger as ILogger } from "pino";
import type { Address } from "viem";

import type { TypedSDK } from "../types";
import type { IMarketCheck } from "./types";

export interface RunMarketChecksOptions {
  checks?: readonly IMarketCheck[];
  /**
   * All credit accounts known to the SDK
   */
  accounts: readonly CreditAccountData[];
  /**
   * Accounts that no service track liquidated, the only ones that are checked
   */
  candidates: readonly Address[];
  sdk: TypedSDK;
  logger: ILogger;
}

/**
 * Runs every check on the candidate accounts it matches.
 * A throw in `matches` yields a failed result for that account, a throw in `run`
 * yields a failed result for every account the check matched
 */
export async function runMarketChecks(
  opts: RunMarketChecksOptions,
): Promise<MarketCheckResult[]> {
  const { checks = [], accounts, sdk, logger } = opts;
  const candidateSet = new AddressSet(opts.candidates);
  const candidates = accounts.filter(a => candidateSet.has(a.creditAccount));

  const results = await Promise.all(
    checks.map(async check => {
      const matched: CreditAccountData[] = [];
      const results: MarketCheckResult[] = [];
      for (const account of candidates) {
        try {
          if (check.matches(account, sdk)) {
            matched.push(account);
          }
        } catch (e) {
          results.push(failedCheckResult(check, account, e, logger));
        }
      }
      if (matched.length > 0) {
        try {
          results.push(...(await check.run(matched, sdk)));
        } catch (e) {
          results.push(
            ...matched.map(a => failedCheckResult(check, a, e, logger)),
          );
        }
      }
      return results;
    }),
  );
  return results.flat();
}

function failedCheckResult(
  check: IMarketCheck,
  account: CreditAccountData,
  e: unknown,
  logger: ILogger,
): MarketCheckResult {
  const message = LiquidatorError.describe(e);
  logger.warn(
    { account: account.creditAccount, check: check.id, error: message },
    `market check ${check.id} failed for ${account.creditAccount}`,
  );
  return {
    check: check.id,
    title: check.id,
    account: account.creditAccount,
    marketBlocked: false,
    summary: `check failed: ${message}`,
    failure: { message },
  };
}
