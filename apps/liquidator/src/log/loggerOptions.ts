import { errorLogMethod, serializeError } from "@gearbox-protocol/cli-utils";
import type { LoggerOptions } from "pino";

import { censor } from "./censor.js";

/**
 * @param mixin adds context to every log line
 */
export function loggerOptions(mixin: () => object): LoggerOptions {
  const executionId = process.env.EXECUTION_ID?.split(":").pop();
  return {
    level: process.env.LOG_LEVEL ?? "debug",
    base: { executionId },
    hooks: { streamWrite: censor, logMethod: errorLogMethod },
    serializers: { err: serializeError },
    mixin,
    formatters: {
      bindings: () => ({}),
      level: label => {
        return {
          level: label,
        };
      },
    },
    // fluent-bit (which is used in our ecs setup with loki) cannot handle unix epoch in millis out of the box
    timestamp: () => `,"time":${Date.now() / 1000.0}`,
  };
}
