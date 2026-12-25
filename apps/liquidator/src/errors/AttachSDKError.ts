import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Loading markets, credit managers and price feeds into the SDK at startup failed
 */
export class AttachSDKError extends LiquidatorError {
  override name = "AttachSDKError";

  constructor(cause: unknown) {
    super(`Failed to attach the SDK: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
