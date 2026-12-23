import { LiquidatorError } from "@gearbox-protocol/cli-utils";

/**
 * The NDJSON file the liquidator writes its results to could not be read
 */
export class ReadResultsFileError extends LiquidatorError {
  override name = "ReadResultsFileError";

  constructor(cause: unknown) {
    super(
      isNotFound(cause)
        ? "Liquidator produced no results file"
        : `Failed to read the liquidator results file: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}

function isNotFound(e: unknown): boolean {
  return (
    typeof e === "object" && e !== null && "code" in e && e.code === "ENOENT"
  );
}
