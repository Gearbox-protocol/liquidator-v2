import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The liquidator's own contract failed to preview the liquidation
 */
export class ContractPreviewError extends LiquidatorError {
  override name = "ContractPreviewError";

  /**
   * @param contract Name of the contract, e.g. `Securitize liquidator helper`
   * @param cause
   */
  constructor(contract: string, cause: unknown) {
    super(
      `${contract} failed to preview the liquidation: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
