import type { OptimisticError } from "@gearbox-protocol/liquidator-v2-config";

const MAX_LENGTH = 80;

/**
 * One-line reason for an alert, built from the typed error of a result. At most 80 characters
 */
export function formatOptimisticError(error: OptimisticError): string {
  return truncate(reason(error));
}

function reason(error: OptimisticError): string {
  switch (error.code) {
    case "reverted":
      return error.functionName
        ? `${error.revert} in ${error.functionName}`
        : error.revert;
    case "tx-reverted":
      return "transaction reverted";
    case "other":
      return error.message;
    case "skipped":
      return `skipped: ${error.reason}`;
  }
}

function truncate(line: string): string {
  return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH - 1)}…` : line;
}
