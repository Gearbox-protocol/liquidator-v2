import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The run did not finish within the configured global timeout
 */
export class RunTimeoutError extends LiquidatorError {
  override name = "RunTimeoutError";

  /**
   * @param timeout duration as configured, e.g. `1h`
   */
  constructor(timeout: string) {
    super(`Timed out after ${timeout}`);
  }
}
