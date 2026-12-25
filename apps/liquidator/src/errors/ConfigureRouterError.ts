import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Reading the router of a partial liquidator contract, or pointing it to the SDK's router, failed
 */
export class ConfigureRouterError extends LiquidatorError {
  override name = "ConfigureRouterError";

  /**
   * @param contract Name of the liquidator contract, e.g. `Aave V310`
   * @param cause
   */
  constructor(contract: string, cause: unknown) {
    super(
      `Failed to configure the router of ${contract}: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
