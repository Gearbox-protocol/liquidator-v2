import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Fetching on-demand price updates for the account's tokens failed
 */
export class FetchPriceUpdatesError extends LiquidatorError {
  override name = "FetchPriceUpdatesError";

  constructor(cause: unknown) {
    super(`Failed to fetch price updates: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
