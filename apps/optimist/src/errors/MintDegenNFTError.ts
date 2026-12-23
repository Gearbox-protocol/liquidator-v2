import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Minting a degen NFT to a borrower on the fork failed or its transaction reverted
 */
export class MintDegenNFTError extends LiquidatorError {
  override name = "MintDegenNFTError";

  constructor(cause: unknown) {
    super(`Failed to mint the degen NFT: ${LiquidatorError.describe(cause)}`, {
      cause,
    });
  }
}
