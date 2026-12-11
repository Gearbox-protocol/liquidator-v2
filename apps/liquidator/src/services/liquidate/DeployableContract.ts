import {
  DeployableContract as BaseDeployableContract,
  type INotificationService,
} from "@gearbox-protocol/cli-utils";
import type {
  CommonSchema,
  Config,
  LiqduiatorConfig,
} from "@gearbox-protocol/liquidator-v2-config";
import { DI } from "../../di.js";
import type { ILogger } from "../../log/index.js";

/**
 * Contract that the liquidator deploys for itself via the public CREATE2 factory
 */
export abstract class DeployableContract<
  TConfig extends CommonSchema = CommonSchema,
> extends BaseDeployableContract {
  @DI.Inject(DI.Config)
  config!: LiqduiatorConfig<TConfig>;

  @DI.Inject(DI.Notifier)
  notifier!: INotificationService;

  public readonly logger: ILogger;

  constructor(name: string) {
    const logger: ILogger = DI.create(DI.Logger, name.replaceAll(" ", ""));
    const config = DI.get(DI.Config) as Config;
    super({
      name,
      logger,
      failFast: config.optimistic,
    });
    this.logger = logger;
  }

  protected async onDeployFailed(): Promise<void> {
    this.notifier.alert(
      `[${this.config.network}] failed to deploy ${this.name}, see logs`,
    );
  }
}
