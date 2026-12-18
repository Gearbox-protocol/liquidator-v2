import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildCastSignatures,
  formatFoundryTracingConfig,
} from "@gearbox-protocol/sdk/onchain";
import type { Abi } from "viem";

/**
 * Private HOME for cast: its signatures cache is seeded from known ABIs,
 * and cast keeps adding its external lookups there between traces
 */
export class CastHome {
  public readonly dir: string;
  /**
   * Number of seeded functions, errors and events
   */
  public readonly signatures: number;

  private constructor(dir: string, signatures: number) {
    this.dir = dir;
    this.signatures = signatures;
  }

  public static async create(abis: readonly Abi[]): Promise<CastHome> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "liquidator-cast-"));
    const cacheDir = path.join(dir, ".foundry", "cache");
    await mkdir(cacheDir, { recursive: true });
    const signatures = buildCastSignatures(abis);
    await writeFile(
      path.join(cacheDir, "signatures"),
      JSON.stringify(signatures),
      "utf-8",
    );
    const count =
      Object.keys(signatures.functions).length +
      Object.keys(signatures.errors).length +
      Object.keys(signatures.events).length;
    return new CastHome(dir, count);
  }

  /**
   * Writes a foundry config with address labels for one trace
   * @returns path of the config file, to be deleted by the caller
   */
  public async writeTracingConfig(
    traceId: string,
    labels: Iterable<readonly [string, string]>,
  ): Promise<string> {
    const file = path.join(this.dir, `${path.parse(traceId).name}.toml`);
    await writeFile(file, formatFoundryTracingConfig({ labels }), "utf-8");
    return file;
  }

  public env(tracingConfig: string): NodeJS.ProcessEnv {
    return { ...process.env, HOME: this.dir, FOUNDRY_CONFIG: tracingConfig };
  }
}
