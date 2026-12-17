import { extname, join } from "node:path";

import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type { IFactory } from "di-at-home";
import { DI } from "../../di.js";
import ConsoleWriter from "./consoleWriter.js";
import FileWriter from "./fileWriter.js";
import type { IOptimisticOutputWriter } from "./types.js";

@DI.Factory(DI.Output)
export class OutputWriterFactory
  implements IFactory<IOptimisticOutputWriter, []>
{
  @DI.Inject(DI.Config)
  config!: Config;

  produce(): IOptimisticOutputWriter {
    const { outDir, outFileName } = this.config;
    if (outFileName) {
      const name = extname(outFileName) ? outFileName : `${outFileName}.ndjson`;
      return new FileWriter(join(outDir, name));
    }
    return new ConsoleWriter();
  }
}
