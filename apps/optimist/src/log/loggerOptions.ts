import {
  createPinoCensor,
  errorLogMethod,
  serializeError,
} from "@gearbox-protocol/cli-utils";
import type { LoggerOptions } from "pino";

import type { Config } from "../config";

/**
 * @param config secrets anywhere in it are censored in the output
 */
export function loggerOptions(config: Pick<Config, "logLevel">): LoggerOptions {
  return {
    level: config.logLevel,
    base: {},
    hooks: {
      streamWrite: createPinoCensor(config),
      logMethod: errorLogMethod,
    },
    serializers: { err: serializeError },
    formatters: {
      bindings: () => ({}),
      level: label => {
        return {
          level: label,
        };
      },
    },
  };
}
