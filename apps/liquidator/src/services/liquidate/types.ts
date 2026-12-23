import type { ILiquidatorHealthResponse } from "@gearbox-protocol/cli-utils";
import type {
  LiquidationStrategyKind,
  StrategyOutcomes,
  StrategyPreviews,
  StrategySetups,
} from "@gearbox-protocol/liquidator-v2-config";
import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import type { Address, Hex, TransactionReceipt } from "viem";

/**
 * Health of the contracts that liquidation strategies deploy
 */
export type LiquidatorContractsHealth = Pick<
  ILiquidatorHealthResponse,
  "partialContracts" | "securitizeHelper"
>;

export interface ILiquidatorService {
  /**
   * Health of the contracts deployed by all strategies of the liquidator
   */
  readonly contractsHealth: LiquidatorContractsHealth;
  launch: () => Promise<void>;
  syncState: (blockNumber: bigint) => Promise<void>;
  liquidate: (accounts: CreditAccountData[]) => Promise<void>;
  liquidateOptimistic: (accounts: CreditAccountData[]) => Promise<void>;
}

/**
 * Transaction to send
 */
export interface LiquidationRequest {
  to: Address;
  data: Hex;
  value?: bigint;
}

/**
 * Fork snapshot of the account being liquidated optimistically.
 * A strategy may take it, never restore it: the runner does that after the account
 */
export interface ISetupSnapshot {
  /**
   * Snapshots the fork, once: later calls wait for the same snapshot
   */
  take: () => Promise<void>;
}

export type MakeLiquidatableResult<
  K extends LiquidationStrategyKind = LiquidationStrategyKind,
> = {
  /**
   * Re-read after making account liquidatable
   */
  account: CreditAccountData;
  /**
   * Strategy-specific setup that made the account liquidatable (absent for
   * strategies without setup, e.g. `full`)
   */
  setup?: StrategySetups<bigint>[K];
};

/**
 * Each phase method throws only the error of its phase, which names the phase in its message.
 * A `LiquidationSkippedError` is never thrown directly: it is the cause of the phase error
 */
export interface ILiquidationStrategy<
  K extends LiquidationStrategyKind = LiquidationStrategyKind,
> {
  name: string;
  /**
   * Stable discriminator used to build the strategy-specific part of OptimisticResult
   */
  readonly kind: K;

  /**
   * Address that receives the liquidation premium / leftover underlying for this
   * strategy. Used to measure liquidator premium in optimistic mode.
   */
  readonly premiumReceiver: Address;

  /**
   * Health of the contracts that the strategy deploys, absent for strategies without own contracts
   */
  readonly contractsHealth?: LiquidatorContractsHealth;

  launch: () => Promise<void>;
  syncState: (blockNumber: bigint) => Promise<void>;
  isApplicable: (ca: CreditAccountData, optimistic: boolean) => boolean;
  /**
   * For optimistic liquidations only: create conditions that make this account liquidatable.
   * A strategy that writes to the fork must take the snapshot before its first write.
   * A strategy with nothing to set up must not take it, so that writes of {@link prepare}
   * (e.g. approvals) happen before the snapshot and are reused by the next account
   * @param ca
   * @param snapshot
   * @throws {SetupLiquidationError}
   */
  makeLiquidatable: (
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ) => Promise<MakeLiquidatableResult<K>>;

  /**
   * Gathers all data required to generate transaction that liquidates account
   * @param ca
   * @throws {PreviewLiquidationError}
   */
  preview: (ca: CreditAccountData) => Promise<StrategyPreviews<bigint>[K]>;
  /**
   * Writes that the liquidation depends on, sent after preview and before simulation.
   * For example, granting an ERC-20 approval when the liquidator pays from own funds.
   *
   * @param account
   * @param preview
   * @throws {PrepareLiquidationError}
   */
  prepare: (
    account: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
  ) => Promise<void>;
  /**
   * Using data gathered by preview step, simulates transaction with `eth_call`.
   * Nothing is written, and gas is not estimated here: `Client` does that via
   * `prepareTransactionRequest` when the transaction is actually sent.
   * In optimistic mode, we create snapshot after that state so that all the loaded storage slots are not reverted on next account.
   *
   * Returned transaction data then can be used to send actual transaction.
   * @param account
   * @param preview
   * @returns
   * @throws {SimulateLiquidationError}
   */
  simulate: (
    account: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
  ) => Promise<LiquidationRequest>;
  /**
   * For optimistic liquidations only: measures what the liquidator got out of
   * the liquidation, called after a successful transaction.
   * @param account
   * @param preview
   * @param receipt
   */
  collectOutcome?: (
    account: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
    receipt: TransactionReceipt,
  ) => Promise<StrategyOutcomes<bigint>[K] | undefined>;
}
