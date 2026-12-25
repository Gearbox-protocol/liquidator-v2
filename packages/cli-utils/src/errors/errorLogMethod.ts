import { LiquidatorError } from "./LiquidatorError.js";

/**
 * pino's `hooks.logMethod` for an error logged without a message, e.g. `logger.error(e)`.
 * pino would use the full error message, with viem boilerplate, endpoint URLs and request body,
 * as the log message: this hook uses {@link LiquidatorError.describe} instead.
 * The error itself is still serialized in full under `err`
 */
export function errorLogMethod(
  this: unknown,
  args: unknown[],
  method: (...args: unknown[]) => void,
): void {
  const [first, second] = args;
  if (typeof second !== "string") {
    const error =
      first instanceof Error
        ? first
        : typeof first === "object" &&
            first !== null &&
            "err" in first &&
            !("msg" in first)
          ? first.err
          : undefined;
    if (error instanceof Error) {
      method.apply(this, [
        first,
        LiquidatorError.describe(error),
        ...args.slice(1),
      ]);
      return;
    }
  }
  method.apply(this, args);
}
