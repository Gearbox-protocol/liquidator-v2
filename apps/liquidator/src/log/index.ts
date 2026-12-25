import type { IFactory } from "di-at-home";
import type { Logger as ILogger } from "pino";
import pino from "pino";

import { DI } from "../di.js";
import { loggerOptions } from "./loggerOptions.js";

@DI.Factory(DI.Logger)
export class LoggerFactory implements IFactory<ILogger, [string]> {
  #logger: ILogger;
  static #logContext: Record<string, any> = {};

  public static setLogContext(context: Record<string, any>): void {
    LoggerFactory.#logContext = context;
  }

  public static clearLogContext(): void {
    LoggerFactory.#logContext = {};
  }

  constructor() {
    this.#logger = pino(
      loggerOptions(() => ({
        ...LoggerFactory.#logContext,
      })),
    );
  }

  public produce(name: string): ILogger {
    return this.#logger.child({ name });
  }
}

export const Logger = (name: string) => DI.Transient(DI.Logger, name);

export type { Logger as ILogger } from "pino";
