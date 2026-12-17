import type { ExecutionReport } from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";

/**
 * Accounts every track is expected to attempt: the accounts with debt at the fork block.
 * Empty when the accounts plugin was not loaded
 */
export function expectedAccounts(
  report: Pick<ExecutionReport, "sdkState">,
): CreditAccountData[] {
  const state = report.sdkState.plugins.accounts;
  return state.loaded ? state.accounts.filter(a => a.debt > 0n) : [];
}
