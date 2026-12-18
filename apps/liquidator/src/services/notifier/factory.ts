import {
  type INotificationService,
  NotificationsService,
} from "@gearbox-protocol/cli-utils";
import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type { IFactory } from "di-at-home";
import { DI } from "../../di.js";
import { type ILogger, Logger } from "../../log/index.js";

@DI.Factory(DI.Notifier)
export class NotifierFactory implements IFactory<INotificationService, []> {
  @Logger("Notifier")
  logger!: ILogger;

  @DI.Inject(DI.Config)
  config!: Config;

  public produce(): INotificationService {
    return new NotificationsService(
      { notifications: this.config.notifications },
      this.logger,
    );
  }
}
