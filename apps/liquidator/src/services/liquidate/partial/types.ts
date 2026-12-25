import type { IPartialContractStatus } from "@gearbox-protocol/cli-utils";
import type { PartialStrategyPreview } from "@gearbox-protocol/liquidator-v2-config";
import type {
  CreditAccountData,
  CreditSuite,
  MultiCall,
  OptimalPartialLiquidation,
  PriceUpdate,
} from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import type { RegistrationFailure } from "../../notifier/index.js";
import type { LiquidationRequest } from "../types.js";

export interface RawPartialLiquidationPreview {
  profit: bigint;
  calls: readonly MultiCall[];
  amountIn: bigint;
  amountOut: bigint;
}

export interface IPartialLiquidatorContract {
  address: Address;
  name: string;
  version: number;
  /**
   * Whether credit manager's accounts are liquidated via this contract
   * @param cm
   */
  serves: (cm: CreditSuite) => boolean;
  /**
   * Deploy status of the contract, its token balances and credit managers.
   * Balances and conversion accounts are as last read by syncState.
   */
  status: IPartialContractStatus;
  /**
   * Adds credit manager that uses this partial liquidation/deleverage contract
   * If the credit manager needs registration, it will be performed during next syncState
   * @param cm
   */
  addCreditManager: (cm: CreditSuite) => Promise<void>;
  /**
   * Performs all actions necessary to make the contract ready for use
   * This includes deploying contracts if necessary, setting router, registering credit managers, etc.
   * Also re-reads token balances and conversion accounts when they are out of date
   * A failed deployment is recorded in the status, except in optimistic mode, where it is thrown.
   * A failed registration is recorded in the status and returned once; it is not retried until restart
   * @returns credit managers whose registration failed during this call and that are not whitelisted
   * @throws {DeployContractError} in optimistic mode
   * @throws {ConfigureRouterError}
   */
  syncState: () => Promise<RegistrationFailure[]>;
  /**
   * Computes optimal partial liquidation off-chain via sdk, using this contract's optimal health factor
   * @param ca
   */
  getOptimalLiquidation: (ca: CreditAccountData) => OptimalPartialLiquidation;
  /**
   * Call to previewPartialLiquidation on liquidator contracts for v310 routers
   * @param ca
   * @param cm
   * @param optimalLiquidation
   * @param priceUpdates
   */
  previewPartialLiquidation: (
    ca: CreditAccountData,
    cm: CreditSuite,
    optimalLiquidation: OptimalPartialLiquidation,
    priceUpdates: PriceUpdate[],
  ) => Promise<RawPartialLiquidationPreview>;
  /**
   * Call to partialLiquidateAndConvert on liquidator contracts for v310 routers
   * @param account
   * @param preview
   */
  partialLiquidateAndConvert: (
    account: CreditAccountData,
    preview: PartialStrategyPreview<bigint>,
  ) => Promise<LiquidationRequest>;
}
