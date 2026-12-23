import { createReadStream } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { S3ClientConfig } from "@aws-sdk/client-s3";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  clientWhitelistItemSchema,
  LiquidatorError,
} from "@gearbox-protocol/cli-utils";
import {
  type ExecutionReport,
  type Failure,
  filterReportByRole,
  type MarketCheckResult,
  type RoleFindings,
  reportRoles,
  type TrackReport,
} from "@gearbox-protocol/liquidator-v2-config";
import { json_stringify } from "@gearbox-protocol/sdk/onchain";
import axios, { isAxiosError } from "axios";
import axiosRetry from "axios-retry";
import parseDuration from "parse-duration";
import type { Logger as ILogger } from "pino";
import { z } from "zod/v4";
import { ExecutionAnalyzer, getAccountTracks, getSummary } from "./analysis";
import type { Config } from "./config";
import type { TaskCallback } from "./config/schema";
import DI from "./di";
import type { ContainerManager } from "./docker";
import { RunTimeoutError } from "./errors";
import { Logger } from "./log/logger";
import { MARKET_CHECKS, runMarketChecks } from "./market";
import { Notifier } from "./notifier";
import Track from "./Track";
import type { ITrack, TypedSDK } from "./types";
import { withTimeout } from "./utils";

export default class Optimist {
  @DI.Inject(DI.Config)
  public readonly config!: Config;

  @DI.Inject(DI.Docker)
  public readonly docker!: ContainerManager;

  @DI.Inject(DI.SDK)
  public readonly sdk!: TypedSDK;

  @Logger("Optimist")
  public readonly logger!: ILogger;

  #s3Client?: S3Client;

  #start = new Date();
  #tracks: ITrack[] = [];
  /**
   * Set as soon as the run is known to have failed: its alert goes out once,
   * and a run that completes after its timeout notifies nobody
   */
  #runFailed = false;

  public async run(): Promise<void> {
    let exitCode = 0;
    try {
      const timeoutMs = parseDuration(this.config.timeout);
      if (!timeoutMs) {
        throw new Error(`invalid timeout expression: ${this.config.timeout}`);
      }
      await withTimeout(
        this.#run(),
        timeoutMs,
        () => new RunTimeoutError(this.config.timeout),
      );
    } catch (e) {
      exitCode = 1;
      const message = this.#reportError(e);
      await this.#alertRunFailure({ message });
    } finally {
      await this.cleanup();
    }
    this.logger.flush(() => {
      process.exit(exitCode);
    });
  }

  public async cleanup(): Promise<void> {
    await this.docker.cleanup(this.config.executionId);
  }

  async #run(): Promise<void> {
    const executionReport: ExecutionReport = {
      id: this.config.executionId,
      start: this.#start,
      end: new Date(),
      tracks: [],
      results: [],
      whitelist: [],
      marketChecks: [],
      sdkState: this.sdk.state,
      gasPrice: 0n,
      findings: [],
    };
    try {
      await this.#init();
      executionReport.sdkState = this.sdk.state;
      executionReport.gasPrice = await this.sdk.client.getGasPrice();
      await this.#loadWhitelist(executionReport);
      const delta = Math.ceil(Date.now() / 1000) - Number(this.sdk.timestamp);
      const blockTime = new Date(Number(this.sdk.timestamp) * 1000);

      this.logger.info(
        `Starting optimistic liquidation cycle on block ${this.sdk.currentBlock} @ ${blockTime} (delta ${delta}s)`,
      );
      const results = await Promise.all(
        this.#tracks.map(async t => {
          const result = await t.run(this.sdk.currentBlock);
          this.#reportProgress();
          return result;
        }),
      );
      executionReport.results = results.flatMap(t => t.results);
      executionReport.tracks = results.map(
        (t): TrackReport => ({
          id: t.id,
          name: t.name,
          emergency: !!this.config.liquidators[t.id]?.setup.emergencyMode,
          role: this.config.liquidators[t.id].role,
          version: t.version,
          start: t.start,
          end: t.end,
          failure: t.failure,
          queued: t.queued,
          notApplicable: t.notApplicable,
          finished: t.finished,
          liquidatorFailure: t.liquidatorFailure,
          anvil: t.anvil,
          liquidator: t.liquidator,
        }),
      );
      executionReport.marketChecks =
        await this.#runMarketChecks(executionReport);
      executionReport.findings = await this.#buildFindings(executionReport);
      this.logger.info("finished");
    } catch (e) {
      const message = LiquidatorError.describe(e);
      this.logger.error(e, message);
      executionReport.failure = { message };
    }
    executionReport.end = new Date();
    // follow anvil-manager i/o conventions for tasks (STEP_CONVENTION.md): main result goes to $OUTPUT_JSON
    const exFile =
      this.config.outputJson ??
      resolve(this.config.containerOutDir, "output.json");
    await writeFile(exFile, json_stringify(executionReport), "utf-8");
    this.logger.info(`saved execution result to ${exFile}`);
    await this.#notify(executionReport);
    await this.#uploadArtifacts();
    await this.#notifyAnvilManager(executionReport);
    this.logger.info(`Execution ${this.config.executionId} finished`);
  }

  async #init(): Promise<void> {
    await mkdir(this.config.containerOutDir, { recursive: true });
    this.logger.debug(
      {
        containerOutDir: this.config.containerOutDir,
        hostOutDir: this.config.hostOutDir,
      },
      "created output dir",
    );
    await this.docker.init();

    this.#tracks = Object.values(this.config.liquidators).map(
      t => new Track(t),
    );
    this.logger.debug({ tracks: this.#tracks.length }, "created liquidators");
    this.#callback({ progress: { completed: 0, total: this.#tracks.length } });
  }

  /**
   * Upload artifacts to s3
   * Do it here, because liquidators can produce arbitrary artifacts (e.g. transaction traces)
   * @returns
   */
  async #uploadArtifacts(): Promise<void> {
    if (!this.config.s3) {
      return;
    }
    let artifacts: string[] = [];
    try {
      artifacts = await readdir(this.config.containerOutDir);
    } catch (e) {
      this.logger.warn(e);
    }
    this.logger.debug(`uploading ${artifacts.length} artifacts to s3`);
    for (let i = 0; i < artifacts.length; i++) {
      const artifact = artifacts[i];
      this.logger.debug(`uploading ${artifact} ${i}/${artifacts.length}`);
      const key = await this.#uploadArtifact(artifact);
      this.logger.debug(
        `uploaded ${artifact} ${i + 1}/${artifacts.length} to ${key}`,
      );
    }
    this.logger.debug("uploaded all artifacts");
  }

  async #uploadArtifact(artifact: string): Promise<string | undefined> {
    const {
      bucket,
      prefix,
      artifactsDir,
      endpoint,
      accessKey,
      region,
      secretKey,
      forcePathStyle,
    } = this.config.s3!;
    const Key = [prefix, this.config.executionId, artifactsDir, artifact]
      .filter(Boolean)
      .join("/");
    try {
      if (!this.#s3Client) {
        const cfg: S3ClientConfig = { endpoint, region, forcePathStyle };
        if (secretKey && accessKey) {
          cfg.credentials = {
            accessKeyId: accessKey.value,
            secretAccessKey: secretKey.value,
          };
        }
        this.#s3Client = new S3Client(cfg);
      }
      const stream = createReadStream(
        resolve(this.config.containerOutDir, artifact),
      );
      const command: PutObjectCommand = new PutObjectCommand({
        Bucket: bucket,
        Key,
        Body: stream,
      });
      await this.#s3Client.send(command);
      return Key;
    } catch (e) {
      this.logger.warn(e);
    }
  }

  /**
   * Checks accounts that no service track liquidated, whitelisted ones included
   */
  async #runMarketChecks(
    executionReport: ExecutionReport,
  ): Promise<MarketCheckResult[]> {
    const candidates = getAccountTracks(
      filterReportByRole(executionReport, "service"),
    )
      .filter(a => !a.tracks.some(t => t.status === "success"))
      .map(a => a.account);
    return runMarketChecks({
      checks: MARKET_CHECKS[this.config.network],
      accounts: this.sdk.plugins.accounts.accounts,
      candidates,
      sdk: this.sdk,
      logger: this.logger,
    });
  }

  /**
   * One entry per role. Findings that do not depend on a role go into the entry of the first role
   */
  async #buildFindings(report: ExecutionReport): Promise<RoleFindings[]> {
    const analyzer = new ExecutionAnalyzer();
    const executionFindings = await analyzer.checkExecution(report);
    const roles = reportRoles(report);
    if (roles.length === 0) {
      roles.push("service");
    }
    return roles.map((role, i) => {
      const findings = analyzer.checkRole(report, role);
      return {
        role,
        findings: i === 0 ? [...findings, ...executionFindings] : findings,
      };
    });
  }

  async #notify(report: ExecutionReport): Promise<void> {
    if (this.#runFailed) {
      return;
    }
    if (report.failure) {
      await this.#alertRunFailure(report.failure);
    }
    if (!this.config.notifications) {
      return;
    }
    const notifier = new Notifier(this.config.notifications);
    for (const roleFindings of report.findings) {
      await notifier.notify(report, roleFindings);
    }
  }

  async #alertRunFailure(failure: Failure): Promise<void> {
    if (this.#runFailed) {
      return;
    }
    this.#runFailed = true;
    if (!this.config.notifications) {
      return;
    }
    await new Notifier(this.config.notifications).notifyRunFailure(failure);
  }

  /**
   * Sets `whitelist` of the report, or `whitelistFailure` when the whitelist could not be loaded
   */
  async #loadWhitelist(report: ExecutionReport): Promise<void> {
    const { anvilManagerApiURL, network } = this.config;
    if (!anvilManagerApiURL) {
      return;
    }
    const endpoint = `${anvilManagerApiURL}/whitelist/liquidator/${network}`;
    const client = axios.create();
    axiosRetry(client, {
      retries: 3,
      retryDelay: n => axiosRetry.exponentialDelay(n, undefined, 1000),
    });
    try {
      const resp = await client.get(endpoint);
      const parsed = z.array(clientWhitelistItemSchema).safeParse(resp.data);
      if (!parsed.success) {
        report.whitelistFailure = {
          message: `invalid whitelist response: ${z.prettifyError(parsed.error)}`,
        };
      } else {
        report.whitelist = parsed.data;
        this.logger.info(
          `loaded ${parsed.data.length} whitelist entries for ${network}`,
        );
      }
    } catch (e) {
      report.whitelistFailure = {
        message: isAxiosError(e) ? e.message : LiquidatorError.describe(e),
      };
    }
    if (report.whitelistFailure) {
      this.logger.warn(
        `failed to load whitelist from ${endpoint}: ${report.whitelistFailure.message}`,
      );
    }
  }

  async #notifyAnvilManager(report: ExecutionReport): Promise<void> {
    if (!this.config.anvilManagerApiURL) {
      return;
    }
    const endpoint = `${this.config.anvilManagerApiURL}/scheduled-optimist`;
    const auth: Record<string, string> = this.config.anvilManagerAPIKey
      ? { Authorization: `Bearer ${this.config.anvilManagerAPIKey.value}` }
      : {};
    this.logger.debug(
      { auth: !!this.config.anvilManagerAPIKey },
      `notifying anvil-manager at ${endpoint}`,
    );
    try {
      const summary = getSummary(report);
      const resp = await axios.post(endpoint, summary, {
        headers: auth,
        timeout: 10_000,
      });
      if (resp.status === 200) {
        this.logger.info(summary, "notified anvil-manager");
      } else {
        this.logger.error(
          `failed to notify anvil-manager: ${resp.status} ${resp.statusText}`,
        );
      }
    } catch (e) {
      if (isAxiosError(e)) {
        this.logger.error(`failed to notify anvil-manager: ${e.message}`);
      } else {
        this.logger.error(`failed to notify anvil-manager: ${e}`);
      }
    }
  }

  #reportError(e: unknown): string {
    const message = LiquidatorError.describe(e);
    this.logger.error(e, message);
    this.#callback({ error: message });
    return message;
  }

  #reportProgress(): void {
    const progress: Array<{ id: string; status: string }> = [];
    let completed = 0;
    for (const t of this.#tracks) {
      progress.push({ id: t.id, status: t.status });
      completed += t.completed ? 1 : 0;
    }
    this.logger.info({ progress }, "liquidators progress");
    this.#callback({ progress: { completed, total: this.#tracks.length } });
  }

  #callback(payload: TaskCallback): void {
    if (!this.config.taskCallbackURL) {
      return;
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.config.taskToken) {
      headers.Authorization = `Bearer ${this.config.taskToken.value}`;
    }
    fetch(this.config.taskCallbackURL, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    })
      .then(() => {
        this.logger.debug(payload, "task callback sent");
      })
      .catch(e => {
        this.logger.error(`failed to call task callback: ${e}`);
      });
  }
}
