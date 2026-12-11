import type {
  IDeployedContractStatus,
  INotificationService,
} from "@gearbox-protocol/cli-utils";
import type {
  CommonSchema,
  LiqduiatorConfig,
} from "@gearbox-protocol/liquidator-v2-config";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { Address } from "viem";
import { DI } from "../../di.js";
import type { ILogger } from "../../log/index.js";

/**
 * Contract that the liquidator deploys for itself via the public CREATE2 factory
 */
export abstract class DeployableContract<
  TConfig extends CommonSchema = CommonSchema,
> {
  @DI.Inject(DI.Config)
  config!: LiqduiatorConfig<TConfig>;

  @DI.Inject(DI.Notifier)
  notifier!: INotificationService;

  public readonly name: string;
  public readonly logger: ILogger;

  #address?: Address;
  #deployFailed = false;

  constructor(name: string) {
    this.name = name;
    this.logger = DI.create(DI.Logger, name.replaceAll(" ", ""));
  }

  /**
   * Makes sure that the contract and everything it depends on exist on-chain and are configured
   * @returns `ensureExists` result of the contract itself
   */
  protected abstract deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType>;

  /**
   * Solidity contract name
   */
  public abstract get contractType(): string;

  /**
   * Tries once; on failure logs, sends one notifier alert and is not retried until restart
   * @returns whether the contract is deployed
   */
  public async ensureDeployed(): Promise<boolean> {
    if (this.isDeployed || this.#deployFailed) {
      return this.isDeployed;
    }
    try {
      const { address, hash } = await this.deploy();
      this.#address = address;
      this.logger.info(
        { tag: "deploy" },
        hash
          ? `deployed ${this.name} at ${address}`
          : `${this.name} already deployed at ${address}`,
      );
    } catch (e) {
      if (this.config.optimistic) {
        throw e;
      }
      this.#deployFailed = true;
      this.logger.error(
        new Error(`failed to deploy ${this.name}`, { cause: e }),
      );
      this.notifier.alert(
        `[${this.config.network}] failed to deploy ${this.name}, see logs`,
      );
    }
    return this.isDeployed;
  }

  public get deployStatus(): IDeployedContractStatus {
    return {
      contractType: this.contractType,
      deployed: {
        value: this.isDeployed,
        status: this.#deployFailed ? "alert" : "healthy",
      },
      address: this.#address,
    };
  }

  public get address(): Address {
    if (!this.#address) {
      throw new Error(`${this.name} is not deployed`);
    }
    return this.#address;
  }

  public get isDeployed(): boolean {
    return !!this.#address;
  }
}
