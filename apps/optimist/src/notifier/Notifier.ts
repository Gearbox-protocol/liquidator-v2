import type {
  ExecutionReport,
  Failure,
  RoleFindings,
} from "@gearbox-protocol/liquidator-v2-config";
import type { Logger as ILogger } from "pino";
import type { Config, NotificationsConfig } from "../config";
import DI from "../di";
import { Logger } from "../log/logger";
import type { TypedSDK } from "../types";
import { renderMessage, renderRunFailure } from "./renderMessage";
import TelegramNotifier from "./TelegramNotifier";
import type { INotifier } from "./types";

export class Notifier {
  @DI.Inject(DI.Config)
  public readonly config!: Config;

  @DI.Inject(DI.SDK)
  public readonly sdk!: TypedSDK;

  @Logger("Notifier")
  public readonly logger!: ILogger;

  #notifiers: INotifier[];

  constructor(options: NotificationsConfig) {
    const notifiers: INotifier[] = [];
    switch (options.type) {
      case "telegram":
        notifiers.push(new TelegramNotifier(options));
        break;
    }
    this.#notifiers = notifiers;
  }

  /**
   * Sends one message for the entry
   * @param report full report, used for the footer and the per-manager stats
   * @param roleFindings the entry to render
   */
  public async notify(
    report: ExecutionReport,
    roleFindings: RoleFindings,
  ): Promise<void> {
    const { role, findings } = roleFindings;
    if (role === "manual" && findings.length === 0) {
      return;
    }
    try {
      this.logger.debug({ role }, "notifying");
      const msg = renderMessage(this.sdk, this.config, report, roleFindings);
      await Promise.all(this.#notifiers.map(n => n.notify([msg])));
    } catch (e) {
      this.logger.error(e);
    }
  }

  /**
   * Sends the severe alert about a run that failed or timed out. Never throws
   */
  public async notifyRunFailure(failure: Failure): Promise<void> {
    try {
      this.logger.debug("notifying about run failure");
      const msg = renderRunFailure(this.sdk, this.config, failure);
      await Promise.all(this.#notifiers.map(n => n.notify([msg])));
    } catch (e) {
      this.logger.error(e, "cannot send run failure alert");
    }
  }
}
