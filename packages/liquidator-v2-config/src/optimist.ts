import type {
  MultiCall,
  PriceUpdate,
  RawTx,
} from "@gearbox-protocol/sdk/onchain";
import type { Address, Hex } from "viem";

export type Numberish = number | string | bigint;

/**
 * Step of an optimistic liquidation, in the order the liquidator runs them
 */
export type LiquidationStep =
  /** Creating the conditions that make the account liquidatable on the fork */
  | "make-liquidatable"
  /** Gathering what the liquidation needs: route, amounts, price updates */
  | "preview"
  /** Writes the liquidation depends on, e.g. approvals */
  | "prepare"
  /** Simulating the liquidation call */
  | "simulate"
  /** Sending the transaction and reading the account after it */
  | "send";

/**
 * Why a liquidator chose not to attempt an account
 */
export type SkipReason =
  /** Full liquidation of a healthy account reverted with `CreditAccountNotLiquidatableException` */
  | "not-liquidatable"
  /** The loss policy refused the liquidation: `CreditAccountNotLiquidatableWithLossException` */
  | "not-liquidatable-with-loss"
  /** The account's credit manager is not registered in the partial liquidator contract */
  | "credit-manager-not-registered"
  /** The optimal partial liquidation amount is zero: the account is healthy enough or its debt is below the minimum */
  | "zero-optimal-amount"
  /** A partial liquidation cannot stay within the borrowing limits */
  | "borrowing-limits"
  /** The partial liquidation preview failed for an account whose optimal liquidation is not repayable */
  | "not-optimally-repayable"
  /** The account holds a token that has no reserve price feed */
  | "no-reserve-price-feed"
  /** Lowering liquidation thresholds cannot make the account liquidatable: its collateral has no weighted value, or its underlying balance covers the debt */
  | "cannot-lower-health-factor"
  /** The SDK says the account cannot be partially liquidated from a wallet */
  | "not-partially-liquidatable"
  /** The liquidator's wallet holds less of the underlying than the liquidation needs */
  | "insufficient-liquidator-balance"
  /** The liquidator is not allowed to receive the liquidated assets (KYC) */
  | "liquidator-not-eligible"
  /** The account holds none of the RWA token that the strategy redeems */
  | "no-rwa-balance"
  /** The RWA liquidator helper says the account cannot be liquidated via stablecoins */
  | "not-liquidatable-via-stablecoins";

/**
 * The liquidator chose not to attempt the account. Not an error of the liquidator
 */
export interface OptimisticSkippedError {
  code: "skipped";
  reason: SkipReason;
  /** Human-readable detail, e.g. `liquidator has 10 USDC, needs 1,200 USDC` */
  message: string;
}

/**
 * One call on the path of a revert
 */
export interface RevertedCall {
  /**
   * Address of the contract that was called: the credit facade, a liquidator contract or a helper.
   */
  contract?: Address;
  /** Label of the contract, the same one the trace file shows, e.g. `Gearbox::RouterV3` */
  label?: string;
  /** Function that was called, e.g. `liquidateCreditAccount`, or its 4-byte selector when it is unknown */
  functionName?: string;
  /**
   * What the contract reverted with: the custom error name (`SafeTransferFailed`),
   * the `require` message, or the 4-byte selector when the error is in none of the liquidator's ABIs
   */
  revert: string;
  /**
   * Arguments of the custom error, as viem decoded them: bigints, strings, booleans,
   * and arrays or objects of those. Absent when it has none
   */
  revertArgs?: readonly unknown[];
}

/**
 * A call or a simulation reverted, and the revert data could be read
 */
export interface OptimisticRevertedError {
  code: "reverted";
  /** Step that was running. Absent when the liquidator could not tell */
  step?: LiquidationStep;
  /**
   * Calls on the path of the revert, outermost first: the last one is where the revert originated.
   * Read from the trace file; a single top-level call when there is no trace
   */
  reverts: RevertedCall[];
}

/**
 * The liquidation transaction was mined and reverted. A receipt carries no reason;
 * the trace file of the result has it
 */
export interface OptimisticTxRevertedError {
  code: "tx-reverted";
  txHash: Hex;
  /**
   * Calls on the path of the revert, outermost first, read from the trace of the transaction.
   * Absent when it could not be read
   */
  reverts?: RevertedCall[];
}

/**
 * Anything else: an RPC failure, a router that found no path, a bug
 */
export interface OptimisticOtherError {
  code: "other";
  /** Step that was running. Absent when the liquidator could not tell */
  step?: LiquidationStep;
  /** `name` of the outermost error, e.g. `HttpRequestError` */
  name: string;
  /**
   * First line of the outermost error's message, followed by the `name` and the first line
   * of its direct cause when it has one: `cant preview full liquidation: HttpRequestError: HTTP request failed`.
   * At most 200 characters
   */
  message: string;
}

/**
 * Why an optimistic liquidation did not liquidate the account
 */
export type OptimisticError =
  | OptimisticSkippedError
  | OptimisticRevertedError
  | OptimisticTxRevertedError
  | OptimisticOtherError;

/**
 * Discriminator for the liquidation strategy that produced an {@link OptimisticResult}.
 * `none` is used when an error occurred before the strategy produced a result.
 */
export type LiquidationStrategyKind =
  | "full"
  | "loss-policy"
  | "rwa-via-stablecoins"
  | "partial"
  | "deleverage"
  | "wallet-full"
  | "wallet-partial"
  | "none";

/**
 * Preview data shared by full and loss-policy strategies (single full liquidation
 * routed through the pathfinder). Carries the execution-only fields (`calls`,
 * `rawTx`, `skipOnFailure`) used to build and send the liquidation tx; these are
 * stored as-is in {@link OptimisticResult}.
 */
export interface FullStrategyPreview<N extends Numberish = Numberish> {
  /**
   * Router's pre-tx estimate (`routerCloseResult.underlyingBalance`) of how much
   * underlying the account holds after all non-underlying collateral is swapped to
   * underlying: existing underlying plus the amount received from swaps.
   */
  routerAmount: N;
  /**
   * Minimum acceptable underlying amount out after applying slippage.
   */
  minAmount?: N;
  /**
   * Multicalls used to liquidate the account.
   */
  calls: readonly MultiCall[];
  /**
   * Raw liquidation transaction produced by the pathfinder.
   */
  rawTx: RawTx;
  /**
   * If true, will not attempt to liquidate this account again.
   */
  skipOnFailure?: boolean;
}

/**
 * Preview data shared by partial and deleverage strategies. Carries the
 * execution-only fields (`calls`, `priceUpdates`, `skipOnFailure`) used to build
 * and send the liquidation tx; these are stored as-is in {@link OptimisticResult}.
 */
export interface PartialStrategyPreview<N extends Numberish = Numberish> {
  /**
   * Token taken out of the account in exchange for repaying part of the debt.
   */
  assetOut: Address;
  /**
   * Amount of {@link assetOut} taken out of the account.
   */
  amountOut: N;
  /**
   * Flash loan amount used to repay the debt during partial liquidation.
   */
  flashLoanAmount: N;
  /**
   * Partial-liquidator contract's previewed profit in underlying token
   * (`previewPartialLiquidation().profit`).
   */
  previewedProfit: N;
  /**
   * On-demand price updates included in the liquidation call.
   */
  priceUpdates: PriceUpdate[];
  /**
   * Multicalls used to liquidate the account.
   */
  calls: readonly MultiCall[];
  /**
   * If true, will not attempt to liquidate this account again.
   */
  skipOnFailure?: boolean;
}

export interface RwaStrategyPreview {
  /**
   * Securitize redemption gateway used during liquidation.
   */
  redemptionGateway: Address;
  /**
   * On-demand price updates included in the liquidation call.
   */
  priceUpdates: PriceUpdate[];
  /**
   * Multicalls used to liquidate the account.
   */
  calls: readonly MultiCall[];
  /**
   * If true, will not attempt to liquidate this account again.
   */
  skipOnFailure?: boolean;
}

/**
 * ERC-20 approval the liquidator must grant before sending the liquidation
 * transaction when it pays from its own funds.
 */
export interface Approval<N extends Numberish = Numberish> {
  /**
   * Credit manager, or the dedicated Midas/Securitize liquidator contract.
   */
  spender: Address;
  /**
   * Credit manager underlying.
   */
  token: Address;
  /**
   * Amount the liquidation pulls plus the SDK's headroom.
   */
  amount: N;
}

/**
 * Delayed withdrawal position the liquidator takes ownership of during
 * liquidation. No tokens move: the redeemer contract changes owner.
 */
export interface Redeemer<N extends Numberish = Numberish> {
  /**
   * Redeemer contract whose ownership moves to the liquidator.
   */
  address?: Address;
  /**
   * Receivable token, e.g. the Securitize stablecoin.
   */
  token: Address;
  /**
   * Amount of {@link token}: exact for claimable withdrawals, estimated for
   * pending ones.
   */
  amount: N;
  /**
   * Estimated unix timestamp (seconds) when the redemption becomes claimable.
   */
  claimableAt?: number;
}

/**
 * Preview data of the wallet strategies: a liquidation paid from the liquidator's
 * own funds, previewed by the sdk.
 */
export interface WalletStrategyPreview<N extends Numberish = Numberish> {
  /**
   * Approval granted in the prepare step, absent when the liquidation path
   * needs no capital from the liquidator.
   */
  approve?: Approval<N>;
  /**
   * Redemption positions the liquidation hands over to the liquidator.
   */
  redeemers: Redeemer<N>[];
  /**
   * Top-level liquidation call, targeting either the credit facade or a
   * dedicated Midas/Securitize liquidator contract.
   */
  calls: readonly MultiCall[];
  /**
   * Liquidation transaction built by the sdk.
   */
  rawTx: RawTx;
  /**
   * If true, will not attempt to liquidate this account again.
   */
  skipOnFailure?: boolean;
}

/**
 * Preview data of the partial wallet strategy: part of the debt is repaid from
 * the liquidator's own funds in exchange for discounted collateral.
 */
export interface WalletPartialStrategyPreview<N extends Numberish = Numberish>
  extends WalletStrategyPreview<N> {
  /**
   * Collateral token seized from the account.
   */
  assetOut: Address;
  /**
   * Estimated amount of {@link assetOut} received by the liquidator.
   */
  amountOut: N;
  /**
   * Underlying paid by the liquidator.
   */
  repaidAmount: N;
  /**
   * Sdk's estimate of the liquidator's profit, in underlying.
   */
  estimatedProfit: N;
}

/**
 * Token amount reported in an {@link OptimisticResult}.
 */
export interface OptimisticAsset<N extends Numberish = Numberish> {
  token: Address;
  amount: N;
}

/**
 * What the liquidator got out of a wallet-funded liquidation.
 */
export interface WalletStrategyOutcome<N extends Numberish = Numberish> {
  /**
   * Balance increases of the liquidator wallet across the liquidation,
   * measured with a `balanceOf` multicall before and after the transaction.
   * Includes phantom tokens such as Securitize pending redemptions.
   */
  received: OptimisticAsset<N>[];
  /**
   * Redemption positions the liquidator now owns, from the compressor preview:
   * the redeemer addresses and claim timestamps that a balance cannot express.
   */
  redeemers: Redeemer<N>[];
}

export interface LossPolicyStrategySetup<N extends Numberish = Numberish> {
  /**
   * Amount the account debt was artificially increased by.
   */
  inducedDebtIncrease: N;
  /**
   * Resulting account debt after the artificial increase.
   */
  newDebt: N;
}

export interface PartialStrategySetup<N extends Numberish = Numberish> {
  /**
   * Mapping token address -> [old LT, new LT]
   */
  ltChanges?: Record<Address, [ltOld: N, ltNew: N]> | null;
  /**
   * Account health factor after changing LTs
   */
  hfNew: N;
}

export interface DeleverageStrategySetup<N extends Numberish = Numberish>
  extends PartialStrategySetup<N> {
  /**
   * True when deleverage bot permissions were force-enabled on the account
   * (false when relying on the production scanner).
   */
  botForceEnabled: boolean;
}

export interface RwaStrategySetup {
  /**
   * Securitize redemption gateway used to redeem the RWA collateral.
   */
  redemptionGateway: Address;
  /**
   * Investor account that owns the RWA position being redeemed.
   */
  investor?: Address;
}

/**
 * Maps each {@link LiquidationStrategyKind} to its preview shape.
 * `none` has no preview.
 */
export interface StrategyPreviews<N extends Numberish = Numberish> {
  full: FullStrategyPreview<N>;
  "loss-policy": FullStrategyPreview<N>;
  partial: PartialStrategyPreview<N>;
  deleverage: PartialStrategyPreview<N>;
  "rwa-via-stablecoins": RwaStrategyPreview;
  "wallet-full": WalletStrategyPreview<N>;
  "wallet-partial": WalletPartialStrategyPreview<N>;
  none: never;
}

/**
 * Maps each {@link LiquidationStrategyKind} to its `outcome` shape (what the
 * liquidator got out of the liquidation). Only strategies that liquidate with
 * own capital report one.
 */
export interface StrategyOutcomes<N extends Numberish = Numberish> {
  full: never;
  "loss-policy": never;
  partial: never;
  deleverage: never;
  "rwa-via-stablecoins": never;
  "wallet-full": WalletStrategyOutcome<N>;
  "wallet-partial": WalletStrategyOutcome<N>;
  none: never;
}

/**
 * Maps each {@link LiquidationStrategyKind} to its `setup` shape (how the account
 * was made liquidatable). `full`/`none` have no setup.
 */
export interface StrategySetups<N extends Numberish = Numberish> {
  full: never;
  "loss-policy": LossPolicyStrategySetup<N>;
  partial: PartialStrategySetup<N>;
  deleverage: DeleverageStrategySetup<N>;
  "rwa-via-stablecoins": RwaStrategySetup;
  "wallet-full": never;
  "wallet-partial": PartialStrategySetup<N>;
  none: never;
}

/**
 * Fields shared by every {@link OptimisticResult}, independent of strategy.
 */
export interface OptimisticResultBase<N extends Numberish = Numberish> {
  /**
   * Credit Manager address
   */
  creditManager: Address;
  /**
   * Borrower address
   */
  borrower: Address;
  /**
   * Credit account address
   */
  account: Address;
  /**
   * Gas used for liquidation from tx recepit
   */
  gasUsed: N;
  /**
   * Multicalls used as parameter in liquidateCreditAccount function
   * Can be null or undfined in case of error
   */
  calls?: MultiCall[] | null;
  /**
   * Realized change in the premium receiver's underlying token balance across the
   * liquidation tx (`underlyingAfter - underlyingBefore`). This is the underlying
   * the liquidator actually pocketed. Measured (not estimated).
   */
  liquidatorPremium: N;
  /**
   * Native token (ETH) spent by the executor across the real liquidation tx
   * (`ethBefore - ethAfter`), stored as a positive value. In practice this is the
   * gas paid, since the liquidation premium is received in the underlying token
   * rather than in native token (no underlying->native swap happens here).
   */
  gasCost: N;
  /**
   * How much time it took to liquidate this account (ms)
   */
  duration?: number;
  /**
   * Parsed version of calls
   * Reason why we do it here is that parser is available in gearbox SDK only, which uses ethers-5 and cannot be imported in other places
   * This field is not available in all the liquidators
   */
  callsHuman?: string[] | null;
  /**
   * Token balances before liquidation
   */
  balancesBefore: Record<Address, N>;
  /**
   * Token after (partial) liquidation
   */
  balancesAfter: Record<Address, N>;
  /**
   * Health factor before liquidation
   */
  hfBefore: N;
  /**
   * Health factor after (partial) liquidation
   */
  hfAfter: N;
  /**
   * Why the account was not liquidated. Absent when the liquidation succeeded
   */
  error?: OptimisticError;
  /**
   * In case of error, name of the cast json trace file: `<credit account>_<suffix>.json`, where suffix is
   * `TRACE_FILE_SUFFIX` (the track id in optimist) or random
   */
  traceFile?: string;
  /**
   * In case when account are liquidated in batches
   */
  batchId?: string;
  /**
   * Track identifier. Defaults to the strategy kind in the liquidator; the
   * optimistic runner (apps/optimist) overwrites it with the actual track id,
   * so several tracks can share one strategy.
   */
  trackId: string;
}

type OptimisticResultByKind<N extends Numberish = Numberish> = {
  [K in LiquidationStrategyKind]: OptimisticResultBase<N> & {
    /**
     * Strategy that produced this result.
     */
    strategy: K;
    /**
     * Strategy-specific setup that made the account liquidatable.
     */
    setup?: StrategySetups<N>[K];
    /**
     * Strategy-specific liquidation preview.
     */
    preview?: StrategyPreviews<N>[K];
    /**
     * Strategy-specific result of the liquidation: what the liquidator got.
     */
    outcome?: StrategyOutcomes<N>[K];
  };
};

/**
 * Optimistic liquidation result format, shared by all liquidators.
 *
 * With the default `K` this is a discriminated union over `strategy`, so narrowing
 * on `result.strategy` refines `setup`/`preview`. Pass a concrete `K` (e.g.
 * `OptimisticResult<bigint, "partial">`) to pin one variant.
 */
export type OptimisticResult<
  N extends Numberish = Numberish,
  K extends LiquidationStrategyKind = LiquidationStrategyKind,
> = OptimisticResultByKind<N>[K];

/**
 * First line of the track file, written once the scanner has selected the accounts
 * and before any of them is attempted. Every account the scanner selected is in exactly one
 * of the two lists
 */
export interface OptimisticStartRecord<N extends Numberish = Numberish> {
  type: "start";
  /**
   * Block the liquidator started from
   */
  startBlock: N;
  /**
   * Accounts the liquidator will attempt, in that order: one of its strategies applies to each
   */
  queued: Address[];
  /**
   * Accounts the scanner selected that no strategy of the liquidator applies to,
   * e.g. accounts without an RWA underlying on the RWA track. They are not attempted
   * and get no result record. Written up front, so that it is known even if the liquidator dies later
   */
  notApplicable: Address[];
}

/**
 * One line per attempted account, written as soon as the attempt is over
 */
export interface OptimisticResultRecord<N extends Numberish = Numberish> {
  type: "result";
  result: OptimisticResult<N>;
}

/**
 * Last line of the track file. Missing when the liquidator was killed
 */
export interface OptimisticEndRecord {
  type: "end";
  /**
   * Error that terminated the liquidator, from its top-level error handlers.
   * Absent when every queued account was attempted
   */
  error?: string;
}

/**
 * One line of the NDJSON track file `<track id>.ndjson`
 */
export type OptimisticRecord<N extends Numberish = Numberish> =
  | OptimisticStartRecord<N>
  | OptimisticResultRecord<N>
  | OptimisticEndRecord;
