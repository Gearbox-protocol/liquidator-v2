import { LiquidatorError } from "./LiquidatorError.js";

/**
 * Deploying a contract that a service needs, or configuring it right after deployment, failed
 */
export class DeployContractError extends LiquidatorError {
  override name = "DeployContractError";

  /**
   * @param contract Name of the contract, e.g. `Aave V310`
   * @param cause
   */
  constructor(contract: string, cause: unknown) {
    super(`Failed to deploy ${contract}: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
