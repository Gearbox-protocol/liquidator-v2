import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The liquidator could not pass the KYC of one Securitize token or one Midas gateway
 */
export class WhitelistInvestorError extends LiquidatorError {
  override name = "WhitelistInvestorError";

  /**
   * @param target Symbol of the token, e.g. `mGLOBAL`, or the label of the gateway when the token is unknown
   * @param provider
   * @param cause
   */
  constructor(
    target: string,
    provider: "Securitize" | "Midas",
    cause: unknown,
  ) {
    super(
      `Failed to whitelist the liquidator for ${target} on ${provider}: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
