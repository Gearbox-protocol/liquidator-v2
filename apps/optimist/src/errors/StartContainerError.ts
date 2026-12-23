import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * Pulling the image of a container, creating or starting it failed
 */
export class StartContainerError extends LiquidatorError {
  override name = "StartContainerError";

  /**
   * @param container What runs in the container: `Anvil` or `liquidator`
   * @param cause
   */
  constructor(container: "Anvil" | "liquidator", cause: unknown) {
    super(
      `Failed to start the ${container} container: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
