import type { MarketCheckResult } from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressSet,
  type CreditAccountData,
} from "@gearbox-protocol/sdk/onchain";
import type { Logger as ILogger } from "pino";

import type { FailedAccount } from "../analysis/getFailedAccounts";
import type { TypedSDK } from "../types";
import type { IMarketCheck } from "./types";

export interface RunMarketChecksOptions {
  checks?: readonly IMarketCheck[];
  /**
   * All credit accounts known to the SDK
   */
  accounts: readonly CreditAccountData[];
  /**
   * Accounts that failed on service tracks, the only ones that are checked
   */
  failed: readonly FailedAccount[];
  sdk: TypedSDK;
  logger: ILogger;
}

/**
 * Runs every check on the failed accounts it matches.
 * A check that throws is logged and yields no results
 */
export async function runMarketChecks(
  opts: RunMarketChecksOptions,
): Promise<MarketCheckResult[]> {
  const { checks = [], accounts, failed, sdk, logger } = opts;
  const failedAccounts = new AddressSet(failed.map(f => f.acc));
  const candidates = accounts.filter(a => failedAccounts.has(a.creditAccount));

  const results = await Promise.all(
    checks.map(async check => {
      try {
        const matched = candidates.filter(a => check.matches(a, sdk));
        if (matched.length === 0) {
          return [];
        }
        return await check.run(matched, sdk);
      } catch (e) {
        logger.warn(`market check ${check.id} failed: ${e}`);
        return [];
      }
    }),
  );
  return results.flat();
}
