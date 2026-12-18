import type { ILogger } from "@gearbox-protocol/sdk/onchain";
import { createNotifier } from "./createNotifier.js";
import SignlNotifier, { type SignlServiceOptions } from "./SignlNotifier.js";
import type { NotificationConfig } from "./schema.js";
import type {
  INotificationService,
  INotifier,
  NotificationLike,
  NotificationSeverity,
} from "./types.js";

export interface NotificationsServiceOptions {
  notifications: NotificationConfig[];
  signl?: SignlServiceOptions;
}

export class NotificationsService implements INotificationService {
  readonly #logger?: ILogger;
  readonly #notifiers: INotifier[] = [];
  readonly #signlNotifier?: SignlNotifier;

  constructor(options: NotificationsServiceOptions, logger?: ILogger) {
    this.#logger = logger;
    for (const n of options.notifications) {
      const notifier = createNotifier(n, logger);
      if (notifier) {
        this.#notifiers.push(notifier);
      }
    }

    if (options.signl) {
      this.#signlNotifier = new SignlNotifier(options.signl);
    } else {
      this.#logger?.warn("signl notifier not configured");
    }
  }

  public signl(message: string, dedupeKey?: string): void {
    this.#signlNotifier?.alert(message, dedupeKey);
  }

  public alert(msg: NotificationLike): void {
    this.#notify(msg, "alert");
  }

  public notify(msg: NotificationLike): void {
    this.#notify(msg, "notification");
  }

  #notify(msg: NotificationLike, severity: NotificationSeverity): void {
    const notification = typeof msg === "string" ? { plain: msg } : msg;
    for (const notifier of this.#notifiers) {
      notifier.notify(notification, severity);
    }
    if (severity === "alert") {
      this.#logger?.warn(notification.plain);
    } else {
      this.#logger?.debug(notification.plain);
    }
  }
}
