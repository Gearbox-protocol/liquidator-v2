import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * A line of the liquidator results file, other than a truncated last one, cannot be read
 */
export class InvalidLiquidatorOutputError extends LiquidatorError {
  override name = "InvalidLiquidatorOutputError";

  /**
   * @param line 1-based line number
   * @param detail What is wrong with the line, when it is more than invalid JSON
   * @param cause
   */
  constructor(line: number, detail?: string, cause?: unknown) {
    const message = `Invalid liquidator output on line ${line}`;
    super(detail ? `${message}: ${detail}` : message, { cause });
  }
}
