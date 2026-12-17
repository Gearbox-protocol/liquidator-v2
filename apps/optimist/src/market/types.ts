import type { MarketCheckResult } from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";

import type { TypedSDK } from "../types";

/**
 * Checks whether market conditions (e.g. redemption liquidity) make credit accounts impossible to liquidate.
 *
 * `sdk` is attached at the block every anvil forked from. Requests through `sdk.client` must be pinned
 * to `sdk.currentBlock`, so that the check sees the same state the liquidators did.
 *
 * `matches` should not throw. A throw from either method marks the affected accounts with a failed
 * result: a throw in `matches` marks that account, a throw in `run` marks every account passed to it.
 */
export interface IMarketCheck {
  readonly id: string;
  /**
   * Synchronous filter over accounts that no service track liquidated. Must not send requests
   */
  matches: (account: CreditAccountData, sdk: TypedSDK) => boolean;
  run: (
    accounts: CreditAccountData[],
    sdk: TypedSDK,
  ) => Promise<MarketCheckResult[]>;
}
