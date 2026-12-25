import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import type { Address } from "viem";

/**
 * Registering a credit manager in a partial liquidator contract failed,
 * including the opening approval on its signature degen NFT
 */
export class RegisterCreditManagerError extends LiquidatorError {
  override name = "RegisterCreditManagerError";

  public readonly creditManager: Address;

  /**
   * @param creditManager
   * @param name Name of the credit manager, e.g. `Chaos Labs USDC`
   * @param contract Name of the liquidator contract, e.g. `Aave V310`
   * @param cause
   */
  constructor(
    creditManager: Address,
    name: string,
    contract: string,
    cause: unknown,
  ) {
    super(
      `Failed to register ${name} in ${contract}: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
    this.creditManager = creditManager;
  }
}
