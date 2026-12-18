import { spawn } from "node:child_process";
import events from "node:events";
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import * as liquidatorAbis from "@gearbox-protocol/liquidator-contracts/abi";
import type {
  CommonSchema,
  LiquidationStep,
  OptimisticError,
  RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressMap,
  json_stringify,
  type OnchainSDK,
  SimulationError,
} from "@gearbox-protocol/sdk/onchain";
import {
  type Abi,
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeFunctionData,
  erc20Abi,
} from "viem";
import { DI } from "../di.js";
import { type ILogger, Logger } from "../log/index.js";
import { errorAbis } from "./abis.js";
import { CastHome } from "./CastHome.js";
import { getOptimisticError } from "./getOptimisticError.js";
import { getRevertedCalls } from "./getRevertedCalls.js";
import { PreDecodedError } from "./PreDecodedError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";
import { traceFileName } from "./traceFileName.js";
import { traceLabels } from "./traceLabels.js";

export interface ExplainOptions {
  saveTrace?: boolean;
  /**
   * Credit account the error belongs to, used to name the trace file
   */
  creditAccount?: Address;
  /**
   * Step of the optimistic liquidation that was running when the error was thrown
   */
  step?: LiquidationStep;
}

export interface ExplainedError {
  errorJson?: string;
  shortMessage: string;
  longMessage: string;
  traceFile?: string;
  error: OptimisticError;
}

type ExplainedText = Omit<ExplainedError, "error">;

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

  public async explain(
    error: unknown,
    opts: ExplainOptions = {},
  ): Promise<ExplainedError> {
    if (error instanceof PreDecodedError) {
      return error.decoded;
    }
    let text: ExplainedText;
    try {
      text = await this.#explain(error, opts);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      text = { shortMessage: message, longMessage: message };
    }
    const labels = this.#getAddressLabels(opts.creditAccount);
    const tracedReverts = text.traceFile
      ? await this.#readRevertedCalls(text.traceFile, labels)
      : undefined;
    return {
      ...text,
      error: getOptimisticError(error, {
        step: opts.step,
        labels,
        tracedReverts,
      }),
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

  async #explain(error: unknown, opts: ExplainOptions): Promise<ExplainedText> {
    if (error instanceof BaseError) {
      let traceFile: string | undefined;
      if (opts.saveTrace) {
        try {
          traceFile = await this.#saveErrorTrace(error, opts.creditAccount);
        } catch {}
      }
      const shortMessages: string[] = [];
      error.walk(e => {
        if (e instanceof BaseError) {
          shortMessages.push(e.shortMessage);
        } else if (e instanceof Error) {
          shortMessages.push(e.message);
        }
        return false;
      });
      const revertData = formatRevertData(error);

      return {
        // errorJson,
        traceFile,
        shortMessage: `${error.name}${revertData}: ${shortMessages.join(": ")}`,
        longMessage: `${error.name}${revertData}: ${error.message}`,
      };
    }
    if (error instanceof Error) {
      return this.#unwrapCause(error);
    }
    const longMessage = `${error}`;
    const shortMessage = longMessage.split("\n")[0].slice(0, 128);
    return {
      longMessage,
      shortMessage,
    };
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
   * @param error
   * @returns
   */
  async #saveErrorTrace(
    e: BaseError,
    creditAccount?: Address,
  ): Promise<string | undefined> {
    let cast: string[] = [];
    // this only works for anvil, so we expect jsonRpcProviders to be set
    const anvilURL = this.config.jsonRpcProviders?.[0];
    if (!anvilURL) {
      return undefined;
    }
    if (e instanceof TransactionRevertedError) {
      cast = [
        "run",
        "--prestate-tracer",
        "--rpc-url",
        anvilURL.value,
        e.receipt.transactionHash,
      ];
    } else {
      const simErr = e.walk(err => err instanceof SimulationError);
      if (simErr instanceof SimulationError) {
        // replays the original calldata, which is more accurate than re-encoding
        // decoded args, and also works when the abi did not cover the function
        cast = simErr.getCastTraceArgs(anvilURL.value);
        this.log.debug(`calling cast ${cast.slice(0, -1).join(" ")} <data>`);
      } else {
        const exErr = e.walk(
          err => err instanceof ContractFunctionExecutionError,
        );
        if (
          exErr instanceof ContractFunctionExecutionError &&
          exErr.contractAddress
        ) {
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

  #unwrapCause(e: Error): Pick<ExplainedText, "longMessage" | "shortMessage"> {
    const shortMessage = e.message.split("\n")[0].slice(0, 128);
    let longMessage = e.message;
    if (e.cause) {
      const cause = this.#unwrapCause(e.cause as Error);
      longMessage = `${longMessage}Cause: ${cause.longMessage}`;
    }
    return { shortMessage, longMessage };
  }
}

/**
 * Prefer the decoded custom error from {@link ContractFunctionRevertedError}.
 * `error.walk()` without a predicate returns the deepest RPC cause, whose
 * `data` is often the raw revert hex — that hides names already decoded higher
 * in the chain (e.g. SafeTransferFailed).
 */
function formatRevertData(error: BaseError): string {
  const reverted = error.walk(e => e instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError) {
    if (reverted.data?.errorName) {
      return ` (revert: ${reverted.data.errorName})`;
    }
    if (reverted.raw) {
      return ` (revert: ${reverted.raw})`;
    }
  }

  const lowLevelError = error.walk();
  if ("data" in lowLevelError) {
    if (
      lowLevelError.data &&
      typeof lowLevelError.data === "object" &&
      "errorName" in lowLevelError.data
    ) {
      return ` (revert: ${lowLevelError.data.errorName})`;
    }
    return ` (revert: ${json_stringify(lowLevelError.data, 0)})`;
  }
  if ("raw" in lowLevelError) {
    return ` (revert: ${lowLevelError.raw})`;
  }
  return "";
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
