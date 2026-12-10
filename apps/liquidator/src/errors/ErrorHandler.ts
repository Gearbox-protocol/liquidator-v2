import { spawn as spawnChild } from "node:child_process";
import events from "node:events";
import { createWriteStream } from "node:fs";
import path from "node:path";
import type { Writable } from "node:stream";
import type { CommonSchema } from "@gearbox-protocol/liquidator-v2-config";
import { json_stringify, SimulationError } from "@gearbox-protocol/sdk/onchain";
import { spawn } from "@homebridge/node-pty-prebuilt-multiarch";
import {
  type Address,
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeFunctionData,
} from "viem";
import { DI } from "../di.js";
import { type ILogger, Logger } from "../log/index.js";
import { PreDecodedError } from "./PreDecodedError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";
import { traceFileName } from "./traceFileName.js";

export interface ExplainOptions {
  saveTrace?: boolean;
  /**
   * Credit account the error belongs to, used to name the trace file
   */
  creditAccount?: Address;
}

export interface ExplainedError {
  errorJson?: string;
  shortMessage: string;
  longMessage: string;
  traceFile?: string;
}

@DI.Injectable(DI.ErrorHandler)
export class ErrorHandler {
  @DI.Inject(DI.Config)
  config!: CommonSchema;

  @Logger("ErrorHandler")
  log!: ILogger;

  public async explain(
    error: unknown,
    opts: ExplainOptions = {},
  ): Promise<ExplainedError> {
    try {
      return await this.#explain(error, opts);
    } catch (e) {
      return {
        shortMessage: e instanceof Error ? e.message : String(e),
        longMessage: e instanceof Error ? e.message : String(e),
      };
    }
  }

  async #explain(
    error: unknown,
    opts: ExplainOptions,
  ): Promise<ExplainedError> {
    if (error instanceof PreDecodedError) {
      return error.decoded;
    }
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

    return this.#runCast(["run", "--rpc-url", anvilURL.value, hash]);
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
      cast = ["run", "--rpc-url", anvilURL.value, e.receipt.transactionHash];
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
    const { castBin, castJson, castTimeout, outDir, traceFileSuffix } =
      this.config;
    if (!castBin || !outDir) {
      return undefined;
    }

    try {
      const castArgs = castJson ? [args[0], "--json", ...args.slice(1)] : args;
      const traceId = traceFileName({
        creditAccount,
        suffix: traceFileSuffix,
        json: castJson,
      });
      const traceFile = path.resolve(outDir, traceId);
      const out = createWriteStream(traceFile, "utf-8");
      await events.once(out, "open");
      const useTimeout = !!castTimeout && !castTimeout.startsWith("0");
      const cmd = useTimeout ? "timeout" : castBin;
      const fullArgs = useTimeout
        ? [castTimeout, castBin, ...castArgs]
        : castArgs;
      const command = [cmd, ...fullArgs].map(shellQuote).join(" ");
      let exitCode: number;
      if (castJson) {
        const loggedArgs = fullArgs.map(a => (a.length > 66 ? "<data>" : a));
        this.log.debug(`running ${[cmd, ...loggedArgs].join(" ")}`);
        exitCode = await this.#spawnPiped(cmd, fullArgs, out);
      } else {
        out.write(`${command}\n`);
        exitCode = await this.#spawnPty(cmd, fullArgs, out);
      }
      out.end();
      // `timeout` exits with 124 when the deadline is reached
      if (useTimeout && exitCode === 124) {
        this.log.warn(`cast timed out after ${castTimeout}: ${command}`);
      }
      this.log.debug(`saved trace file: ${traceFile}`);
      return traceId;
    } catch (e) {
      this.log.warn(`failed to save trace: ${e}`);
    }
  }

  /**
   * Uses node-pty instead of node:child_process to have colored output.
   * The pty merges stderr into the output.
   */
  async #spawnPty(cmd: string, args: string[], out: Writable): Promise<number> {
    const pty = spawn(cmd, args, { cols: 1024 });
    pty.onData(data => out.write(data));
    return new Promise<number>(resolve => {
      pty.onExit(({ exitCode }) => resolve(exitCode));
    });
  }

  /**
   * Writes only stdout to the output, so that cast's stderr
   * (warnings, progress, errors) does not corrupt json output
   */
  async #spawnPiped(
    cmd: string,
    args: string[],
    out: Writable,
  ): Promise<number> {
    const child = spawnChild(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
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

  #unwrapCause(e: Error): Pick<ExplainedError, "longMessage" | "shortMessage"> {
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
