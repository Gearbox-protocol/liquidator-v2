import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The Anvil container started, but its fork did not answer or could not be configured
 */
export class ForkNotReadyError extends LiquidatorError {
  override name = "ForkNotReadyError";

  constructor(cause: unknown) {
    super(`Anvil fork is not ready: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
