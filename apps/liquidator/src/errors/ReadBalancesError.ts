import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Optimistic mode only: reading the liquidator's balances before the liquidation failed
 */
export class ReadBalancesError extends LiquidatorError {
  override name = "ReadBalancesError";

  constructor(cause: unknown) {
    super(
      `Failed to read liquidator balances before liquidation: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
