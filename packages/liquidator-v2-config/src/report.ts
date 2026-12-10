import type { ClientWhitelistItem } from "@gearbox-protocol/cli-utils";
import type { GearboxState } from "@gearbox-protocol/sdk/onchain";
import type { AccountsPlugin } from "@gearbox-protocol/sdk/plugins/accounts";
import type { Address } from "viem";

import type { OptimisticResult } from "./optimist.js";

export type TypedSDKState = GearboxState<{
  readonly accounts: AccountsPlugin;
}>;

export type WhitelistEntry = ClientWhitelistItem;

/**
 * Human-readable labels for credit accounts, keyed by checksummed credit account address
 */
export type AccountLabels = Record<Address, string>;

/**
 * Who a track stands for:
 * - `service` is a liquidation service that runs in production;
 * - `manual` is a liquidation that someone performs by hand, e.g. from their wallet.
 */
export type TrackRole = "service" | "manual";

export interface TrackReport {
  id: string;
  name: string;
  start: Date;
  end: Date;
  version: string;
  emergency: boolean;
  /**
   * Missing in reports produced before roles were introduced, which means `service`
   */
  role?: TrackRole;
}

/**
 * Verdict of one market check on one credit account.
 * The numbers behind the verdict are not stored here, they are in the optimist log.
 */
export interface MarketCheckResult {
  /**
   * Check id, e.g. `midas-mf-one-liquidity`
   */
  check: string;
  /**
   * Human-readable check name, e.g. `mF-ONE instant redemption liquidity`
   */
  title: string;
  account: Address;
  /**
   * Market conditions make the account impossible to liquidate
   */
  marketBlocked: boolean;
  /**
   * One-line explanation of the verdict, e.g. `available 2.91 USDC < required 32,851.04 USDC (10% of position)`
   */
  summary: string;
}

export interface ExecutionReport {
  /**
   * execution_id to view logs in grafana
   */
  id: string;
  start: Date;
  end: Date;
  /**
   * Top-level error in optimistic runner execution (e.g. terminated early)
   */
  error?: string;
  /**
   * Executed tracks
   */
  tracks: TrackReport[];
  /**
   * Account liquidation results (for all tracks together)
   */
  results: OptimisticResult[];
  /**
   * Account/CM/Token addresses that we do not need to alert about, if they cannot be liquidated
   */
  whitelist?: WhitelistEntry[];
  /**
   * Market check verdicts for accounts that failed on service tracks, passing ones included.
   * Missing in reports produced before market checks were introduced
   */
  marketChecks?: MarketCheckResult[];
  /**
   * Human-readable credit account labels, loaded from external file
   */
  accountLabels?: AccountLabels;
  /**
   * Gearbox SDK state when it was attached
   */
  sdkState: TypedSDKState;
  /**
   * Gas price (wei) at execution block, from sdk.client.getGasPrice()
   */
  gasPrice: bigint;
}
