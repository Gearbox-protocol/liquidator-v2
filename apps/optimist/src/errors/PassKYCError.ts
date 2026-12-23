import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Passing the KYC of RWA tokens and Midas gateways failed as a whole.
 * A single token or gateway that fails is a {@link WhitelistInvestorError} and only a warning
 */
export class PassKYCError extends LiquidatorError {
  override name = "PassKYCError";

  constructor(cause: unknown) {
    super(
      `Failed to pass KYC for the liquidator: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
