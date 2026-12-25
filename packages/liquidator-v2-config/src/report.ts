import type { ClientWhitelistItem } from "@gearbox-protocol/cli-utils";
import type { GearboxState } from "@gearbox-protocol/sdk/onchain";
import type { AccountsPlugin } from "@gearbox-protocol/sdk/plugins/accounts";
import type { Address } from "viem";

import type { RoleFindings } from "./findings.js";
import type { Failure, OptimisticResult } from "./optimist.js";

export type TypedSDKState = GearboxState<{
  readonly accounts: AccountsPlugin;
}>;

export type WhitelistEntry = ClientWhitelistItem;

/**
 * Who a track stands for:
 * - `service` is a liquidation service that runs in production;
 * - `manual` is a liquidation that someone performs by hand, e.g. from their wallet.
 */
export type TrackRole = "service" | "manual";

/**
 * Final state of a docker container that exited
 */
export interface ContainerExit {
  /**
   * Exit code of the container process. 137 is SIGKILL,
   * 124 is the deadline of the `timeout` wrapper that anvil runs under
   */
  exitCode: number;
  /**
   * Docker killed the container for exceeding its memory limit
   */
  oomKilled: boolean;
  /**
   * When the container exited
   */
  finishedAt: Date;
}

export interface TrackReport {
  id: string;
  name: string;
  start: Date;
  end: Date;
  version: string;
  emergency: boolean;
  role: TrackRole;
  /**
   * What failed in optimist while running the track or reading its results:
   * container start, fork readiness, fork setup, results file missing or not parseable,
   * e.g. `Timed out waiting for confirmation of zeroing collateral LTs`
   */
  failure?: Failure;
  /**
   * Accounts the liquidator set out to attempt, from the start record of the track file.
   * Absent when the liquidator died before it wrote the start record
   */
  queued?: Address[];
  /**
   * Accounts no strategy of the liquidator applies to, from the start record of the track file.
   * Absent when the liquidator died before it wrote the start record
   */
  notApplicable?: Address[];
  /**
   * The track file ends with an end record that has no failure:
   * the liquidator attempted every queued account
   */
  finished: boolean;
  /**
   * Failure from the end record of the track file: what terminated the liquidator
   */
  liquidatorFailure?: Failure;
  /**
   * Set when anvil exited on its own, before optimist stopped it.
   * Nothing the track reported after `finishedAt` can be trusted
   */
  anvil?: ContainerExit;
  /**
   * Final state of the liquidator container. Absent when it was never started
   */
  liquidator?: ContainerExit;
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
  /**
   * Set when the check threw for this account. `marketBlocked` is then `false` and carries
   * no information, `title` is the check id and `summary` is `check failed: <message>`
   */
  failure?: Failure;
}

export interface ExecutionReport {
  /**
   * execution_id to view logs in grafana
   */
  id: string;
  start: Date;
  end: Date;
  /**
   * What failed in the optimistic runner as a whole (e.g. terminated early)
   */
  failure?: Failure;
  /**
   * Executed tracks
   */
  tracks: TrackReport[];
  /**
   * Account liquidation results (for all tracks together)
   */
  results: OptimisticResult[];
  /**
   * Account/CM/Token addresses that we do not need to alert about, if they cannot be liquidated.
   * Empty when no whitelist is configured or it could not be loaded
   */
  whitelist: WhitelistEntry[];
  /**
   * Set when the whitelist could not be loaded, e.g. `Request failed with status code 503`.
   * `whitelist` is then empty, and that says nothing about which accounts are whitelisted
   */
  whitelistFailure?: Failure;
  /**
   * Market check results for the accounts that were checked, passing ones included.
   * Empty when the network has no market checks
   */
  marketChecks: MarketCheckResult[];
  /**
   * Gearbox SDK state when it was attached
   */
  sdkState: TypedSDKState;
  /**
   * Gas price (wei) at execution block, from sdk.client.getGasPrice()
   */
  gasPrice: bigint;
  /**
   * What was concluded from the run, one entry per role.
   * Every reader of the report renders these; none of them derives its own
   */
  findings: RoleFindings[];
}
