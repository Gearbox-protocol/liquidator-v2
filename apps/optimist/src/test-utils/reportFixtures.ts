import type {
  ExecutionReport,
  LiquidationFailure,
  MarketCheckResult,
  OptimisticResult,
  OptimisticResultBase,
  TrackReport,
  TypedSDKState,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

export const SKIPPED: LiquidationFailure = {
  code: "skipped",
  reason: "zero-optimal-amount",
  message: "Partial liquidation preview: optimal liquidation amount is zero",
};

export const REVERTED: LiquidationFailure = {
  code: "reverted",
  message:
    "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
  reverts: [
    {
      label: "Gearbox::CreditFacadeV3",
      functionName: "liquidateCreditAccount",
      revert: "SafeTransferFailed",
    },
  ],
};

/**
 * First item that matches. Throws when the fixture has none, so a refreshed fixture
 * that lacks the condition fails loudly
 */
export function mustFind<T>(
  items: readonly T[],
  predicate: (item: T) => boolean,
): T {
  const found = items.find(predicate);
  if (found === undefined) {
    throw new Error(`fixture has no item matching ${predicate}`);
  }
  return found;
}

/**
 * Every account of the fixture state, in state order
 */
export function stateAccounts(state: TypedSDKState): CreditAccountData[] {
  const plugin = state.plugins.accounts;
  if (!plugin.loaded) {
    throw new Error("fixture state has no accounts");
  }
  return plugin.accounts;
}

/**
 * Accounts of the fixture state that have debt, in state order
 */
export function debtAccounts(state: TypedSDKState): CreditAccountData[] {
  return stateAccounts(state).filter(a => a.debt > 0n);
}

/**
 * Report of a run on the given state. Has no tracks, results, whitelist, market checks
 * or findings unless `fields` sets them
 */
export function executionReport(
  sdkState: TypedSDKState,
  fields: Partial<ExecutionReport> = {},
): ExecutionReport {
  return {
    id: "test",
    start: new Date(0),
    end: new Date(0),
    tracks: [],
    results: [],
    whitelist: [],
    marketChecks: [],
    sdkState,
    gasPrice: 0n,
    findings: [],
    ...fields,
  };
}

/**
 * Service track that ran to the end. `fields` sets the start record and anything that went wrong
 */
export function trackReport(
  id: string,
  fields: Partial<TrackReport> = {},
): TrackReport {
  return {
    id,
    name: id,
    start: new Date(0),
    end: new Date(0),
    version: "test",
    emergency: false,
    role: "service",
    finished: true,
    ...fields,
  };
}

/**
 * Result of a full liquidation of the account on the track. Succeeded unless `failure` is given.
 * Balances before are the account's balances in the fixture state; what was measured after
 * the liquidation is absent unless `fields` sets it
 */
export function optimisticResult(
  ca: CreditAccountData,
  trackId: string,
  failure?: LiquidationFailure,
  fields: Partial<OptimisticResultBase<bigint>> = {},
): OptimisticResult<bigint> {
  return {
    strategy: "full",
    trackId,
    creditManager: ca.creditManager,
    borrower: ca.owner,
    account: ca.creditAccount,
    gasUsed: 0n,
    balancesBefore: Object.fromEntries(
      ca.tokens.map(t => [t.token, t.balance]),
    ),
    hfBefore: ca.healthFactor,
    failure,
    ...fields,
  };
}

export function marketCheck(
  account: Address,
  verdict: "blocked" | "passed" | "threw",
  check = "test-check",
): MarketCheckResult {
  if (verdict === "threw") {
    return {
      check,
      title: check,
      account,
      marketBlocked: false,
      summary: "check failed: boom",
      failure: { message: "boom" },
    };
  }
  return {
    check,
    title: "Test check",
    account,
    marketBlocked: verdict === "blocked",
    summary: "test",
  };
}
