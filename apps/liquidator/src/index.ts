// These imports are required to establish correct order of dependency injections
import "./errors/index.js";
import "./services/Client.js";
import "./services/HealthCheckerService.js";
import "./services/WhitelistFactory.js";
import "./services/Scanner.js";
import "./services/DeleverageService.js";
import "./services/liquidate/index.js";
import "./services/output/index.js";
import "./services/notifier/index.js";

import { setTimeout } from "node:timers/promises";

import { LiquidatorError } from "@gearbox-protocol/cli-utils";
import {
  secretsManagerProxy,
  ssmManagerProxy,
  Zommand,
} from "@gearbox-protocol/cli-utils/node";
import {
  ConfigImplementation,
  ConfigSchema,
} from "@gearbox-protocol/liquidator-v2-config";
import attachSDK from "./attachSDK.js";
import { DI } from "./di.js";
import Liquidator from "./Liquidator.js";
import { initCensor } from "./log/censor.js";
import type { IOptimisticOutputWriter } from "./services/output/index.js";
import { createTransport } from "./utils/index.js";
import version from "./version.js";

Error.stackTraceLimit = Infinity;

/**
 * Does not depend on the config, so it can log crashes that happen before the config is parsed
 */
const logger = DI.create(DI.Logger, "App");

/**
 * Set once the config is parsed, in optimistic mode only
 */
let optimisticOutput: IOptimisticOutputWriter | undefined;

/**
 * Appends the end record with the failure that terminates the liquidator.
 * A crash before the config is parsed has nowhere to write
 */
async function appendEndRecord(e: unknown): Promise<void> {
  try {
    await optimisticOutput?.append({
      type: "end",
      failure: { message: LiquidatorError.describe(e) },
    });
  } catch (err) {
    logger.error(err);
  }
}

process.on("uncaughtException", async e => {
  logger.fatal(e);
  await appendEndRecord(e);
  process.exit(1);
});

process.on("unhandledRejection", async e => {
  logger.fatal(e);
  await appendEndRecord(e);
  process.exit(1);
});

const program = new Zommand("liquidator-v2", {
  schema: ConfigSchema,
  configFile: true,
  templateData: {
    ...process.env,
    sm: secretsManagerProxy(),
    ssm: ssmManagerProxy(),
  },
})
  .description("Liquidator v2")
  .version(version)
  .action(async schema => {
    initCensor(schema);
    const msg = [
      `Launching liquidator v${version} in`,
      schema.optimistic ? "optimistic" : "",
      schema.liquidationMode,
      "mode",
    ]
      .filter(Boolean)
      .join(" ");
    logger.info(schema, msg);

    const config = new ConfigImplementation(schema);
    DI.set(DI.Config, config);

    const output = DI.create(DI.Output);
    DI.set(DI.Output, output);
    if (schema.optimistic) {
      optimisticOutput = output;
    }

    const notifier = DI.create(DI.Notifier);
    DI.set(DI.Notifier, notifier);

    const transport = createTransport(schema, logger, notifier);
    DI.set(DI.Transport, transport);

    await config.initialize(transport);

    const sdk = await attachSDK();
    DI.set(DI.SDK, sdk);

    const app = new Liquidator();
    await app.launch();
  });

program.parseAsync().catch(async e => {
  logger.fatal(e);
  await appendEndRecord(e);
  await setTimeout(10000);
  process.exit(1);
});
