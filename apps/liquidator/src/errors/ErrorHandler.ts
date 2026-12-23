import { spawn } from "node:child_process";
import events from "node:events";
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { causeChain } from "@gearbox-protocol/cli-utils";
import * as liquidatorAbis from "@gearbox-protocol/liquidator-contracts/abi";
import type {
  CommonSchema,
  LiquidationFailure,
  RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressMap,
  type OnchainSDK,
  SimulationError,
} from "@gearbox-protocol/sdk/onchain";
import {
  type Abi,
  type Address,
  ContractFunctionExecutionError,
  encodeFunctionData,
  erc20Abi,
  type Hex,
} from "viem";
import { DI } from "../di.js";
import { type ILogger, Logger } from "../log/index.js";
import { errorAbis } from "./abis.js";
import { CastHome } from "./CastHome.js";
import { getLiquidationFailure } from "./getLiquidationFailure.js";
import { getRevertedCalls } from "./getRevertedCalls.js";
import { getTransactionHash } from "./getTransactionHash.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";
import { traceFileName } from "./traceFileName.js";
import { traceLabels } from "./traceLabels.js";

export interface ExplainOptions {
  saveTrace?: boolean;
  /**
   * Credit account the error belongs to, used to name the trace file
   */
  creditAccount?: Address;
}

/**
 * A failed liquidation attempt, explained. Only `failure` is serialized
 */
export interface ExplainedLiquidation {
  failure: LiquidationFailure;
  /** Name of the trace file saved for the failure */
  traceFile?: string;
  /** Transaction the failed attempt submitted, which may have reverted or may still be pending */
  txHash?: Hex;
}

@DI.Injectable(DI.ErrorHandler)
export class ErrorHandler {
  @DI.Inject(DI.Config)
  config!: CommonSchema;

  @DI.Inject(DI.SDK)
  sdk!: OnchainSDK;

  @Logger("ErrorHandler")
  log!: ILogger;

  /**
   * Prepared once, before the first cast run; resolves to undefined if that failed
   */
  #castHome?: Promise<CastHome | undefined>;

  /**
   * Every ABI the liquidator knows: cast decodes traces with them
   */
  #abis?: Abi[];

  /**
   * Errors of {@link #abis}, to decode revert data read from traces
   */
  #errorAbi?: Abi;

  /**
   * Classifies a failed liquidation attempt and, when asked, saves its trace and reads the reverted calls from it.
   * The message of the failure is the error's own
   */
  public async explain(
    error: unknown,
    opts: ExplainOptions = {},
  ): Promise<ExplainedLiquidation> {
    let traceFile: string | undefined;
    if (opts.saveTrace) {
      try {
        traceFile = await this.#saveErrorTrace(
          causeChain(error),
          opts.creditAccount,
        );
      } catch (e) {
        this.log.warn(`failed to save trace: ${e}`);
      }
    }
    const labels = this.#getAddressLabels(opts.creditAccount);
    const tracedReverts = traceFile
      ? await this.#readRevertedCalls(traceFile, labels)
      : undefined;
    return {
      failure: getLiquidationFailure(error, { labels, tracedReverts }),
      traceFile,
      txHash: getTransactionHash(error),
    };
  }

  /**
   * Calls on the path of the revert in a saved trace file.
   * Undefined when the file cannot be read, e.g. cast timed out and left it incomplete
   */
  async #readRevertedCalls(
    traceFile: string,
    labels?: AddressMap<string>,
  ): Promise<RevertedCall[] | undefined> {
    try {
      const content = await readFile(
        path.resolve(this.config.outDir, traceFile),
        "utf-8",
      );
      return getRevertedCalls(JSON.parse(content), {
        abi: this.#getErrorAbi(),
        labels,
      });
    } catch (e) {
      this.log.debug(
        `cannot read reverted calls from ${traceFile}: ${`${e}`.slice(0, 300)}`,
      );
      return undefined;
    }
  }

  #getAddressLabels(creditAccount?: Address): AddressMap<string> | undefined {
    try {
      return new AddressMap(traceLabels(this.sdk, creditAccount));
    } catch (e) {
      this.log.debug(`cannot get address labels: ${e}`);
      return undefined;
    }
  }

  #getAbis(): Abi[] {
    this.#abis ??= [
      ...this.sdk.contractAbis(),
      ...Object.values(liquidatorAbis),
      errorAbis,
      erc20Abi,
    ];
    return this.#abis;
  }

  #getErrorAbi(): Abi {
    this.#errorAbi ??= this.#getAbis()
      .flat()
      .filter(item => item.type === "error");
    return this.#errorAbi;
  }

  public async saveTransactionTrace(hash: string): Promise<string | undefined> {
    // this only works for anvil, so we expect jsonRpcProviders to be set
    const anvilURL = this.config.jsonRpcProviders?.[0];
    if (!anvilURL) {
      return undefined;
    }

    return this.#runCast([
      "run",
      "--prestate-tracer",
      "--rpc-url",
      anvilURL.value,
      hash,
    ]);
  }

  /**
   * Safely tries to save trace of failed transaction to configured output
   * @param chain error and its causes, outermost first
   * @returns
   */
  async #saveErrorTrace(
    chain: unknown[],
    creditAccount?: Address,
  ): Promise<string | undefined> {
    let cast: string[] = [];
    // this only works for anvil, so we expect jsonRpcProviders to be set
    const anvilURL = this.config.jsonRpcProviders?.[0];
    if (!anvilURL) {
      return undefined;
    }
    const mined = chain.find(e => e instanceof TransactionRevertedError);
    if (mined) {
      cast = [
        "run",
        "--prestate-tracer",
        "--rpc-url",
        anvilURL.value,
        mined.receipt.transactionHash,
      ];
    } else {
      const simErr = chain.find(e => e instanceof SimulationError);
      if (simErr) {
        // replays the original calldata, which is more accurate than re-encoding
        // decoded args, and also works when the abi did not cover the function
        cast = simErr.getCastTraceArgs(anvilURL.value);
        this.log.debug(`calling cast ${cast.slice(0, -1).join(" ")} <data>`);
      } else {
        const exErr = chain.find(
          e => e instanceof ContractFunctionExecutionError,
        );
        if (exErr?.contractAddress) {
          const data = encodeFunctionData({
            abi: exErr.abi,
            args: exErr.args,
            functionName: exErr.functionName,
          });
          cast = [
            "call",
            "--trace",
            "--rpc-url",
            anvilURL.value,
            ...(exErr.sender ? ["--from", exErr.sender] : []),
            exErr.contractAddress,
            // data,
          ];
          this.log.debug(`calling cast ${cast.join(" ")} <data>`);
          cast.push(data);
        }
      }
    }
    if (!cast.length) {
      return undefined;
    }
    return this.#runCast(cast, creditAccount);
  }

  /**
   * Runs cast cli command and saves output to a file named after the credit account
   * @param args
   * @param creditAccount
   * @returns
   */
  async #runCast(
    args: string[],
    creditAccount?: Address,
  ): Promise<string | undefined> {
    const { castBin, castTimeout, outDir, traceFileSuffix } = this.config;
    if (!castBin || !outDir) {
      return undefined;
    }

    let tracingConfig: string | undefined;
    try {
      const castArgs = [args[0], "--json", ...args.slice(1)];
      const traceId = traceFileName({ creditAccount, suffix: traceFileSuffix });
      const castHome = await this.#getCastHome();
      if (castHome) {
        tracingConfig = await this.#writeTracingConfig(
          castHome,
          traceId,
          creditAccount,
        );
      }
      const env =
        castHome && tracingConfig ? castHome.env(tracingConfig) : undefined;
      const traceFile = path.resolve(outDir, traceId);
      const out = createWriteStream(traceFile, "utf-8");
      await events.once(out, "open");
      const useTimeout = !!castTimeout && !castTimeout.startsWith("0");
      const cmd = useTimeout ? "timeout" : castBin;
      const fullArgs = useTimeout
        ? [castTimeout, castBin, ...castArgs]
        : castArgs;
      const command = [cmd, ...fullArgs].map(shellQuote).join(" ");
      const loggedArgs = fullArgs.map(a => (a.length > 66 ? "<data>" : a));
      this.log.debug(`running ${[cmd, ...loggedArgs].join(" ")}`);
      const exitCode = await this.#spawnPiped(cmd, fullArgs, out, env);
      // the file is read back right after this returns
      out.end();
      await finished(out);
      // `timeout` exits with 124 when the deadline is reached
      if (useTimeout && exitCode === 124) {
        this.log.warn(`cast timed out after ${castTimeout}: ${command}`);
      }
      this.log.debug(`saved trace file: ${traceFile}`);
      return traceId;
    } catch (e) {
      this.log.warn(`failed to save trace: ${e}`);
    } finally {
      if (tracingConfig) {
        await rm(tracingConfig, { force: true }).catch(() => {});
      }
    }
  }

  #getCastHome(): Promise<CastHome | undefined> {
    this.#castHome ??= this.#createCastHome();
    return this.#castHome;
  }

  async #createCastHome(): Promise<CastHome | undefined> {
    const start = performance.now();
    try {
      const abis = this.#getAbis();
      const home = await CastHome.create(abis);
      const elapsed = Math.round(performance.now() - start);
      this.log.debug(
        `prepared cast home in ${elapsed}ms with ${home.signatures} signatures from ${abis.length} abis: ${home.dir}`,
      );
      return home;
    } catch (e) {
      const elapsed = Math.round(performance.now() - start);
      this.log.warn(
        `failed to prepare cast home in ${elapsed}ms, traces will not be labelled: ${e}`,
      );
      return undefined;
    }
  }

  async #writeTracingConfig(
    castHome: CastHome,
    traceId: string,
    creditAccount?: Address,
  ): Promise<string | undefined> {
    try {
      return await castHome.writeTracingConfig(
        traceId,
        traceLabels(this.sdk, creditAccount),
      );
    } catch (e) {
      this.log.warn(`failed to write cast tracing config: ${e}`);
      return undefined;
    }
  }

  /**
   * Writes only stdout to the output, so that cast's stderr
   * (warnings, progress, errors) does not corrupt json output
   */
  async #spawnPiped(
    cmd: string,
    args: string[],
    out: Writable,
    env?: NodeJS.ProcessEnv,
  ): Promise<number> {
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    child.stdout.pipe(out, { end: false });
    let stderr = "";
    child.stderr.setEncoding("utf-8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", code => resolve(code ?? -1));
    });
    if (stderr.trim()) {
      this.log.debug(`cast exited with code ${exitCode}, stderr: ${stderr}`);
    }
    return exitCode;
  }
}

function shellQuote(arg: string): string {
  if (arg === "") {
    return "''";
  }
  if (/^[A-Za-z0-9_\-./:=@%+,]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}
