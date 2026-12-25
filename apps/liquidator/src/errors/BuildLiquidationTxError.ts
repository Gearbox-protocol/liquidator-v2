import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The SDK failed to build the transaction that liquidates from the liquidator's wallet
 */
export class BuildLiquidationTxError extends LiquidatorError {
  override name = "BuildLiquidationTxError";

  constructor(cause: unknown) {
    super(
      `Failed to build liquidation transaction: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
