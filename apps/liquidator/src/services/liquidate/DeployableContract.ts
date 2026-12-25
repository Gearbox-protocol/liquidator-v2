import {
  DeployableContract as BaseDeployableContract,
  type DeployContractError,
  type INotificationService,
} from "@gearbox-protocol/cli-utils";
import {
  type CommonSchema,
  type Config,
  formatFailureReason,
  type LiqduiatorConfig,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  Create2Deployer,
  type Create2Parameters,
  type EnsureExistsUsingPublicCreate2ReturnType,
} from "@gearbox-protocol/sdk/dev";
import type { OnchainSDK } from "@gearbox-protocol/sdk/onchain";
import type {
  Abi,
  Account,
  Chain,
  ContractConstructorArgs,
  Hex,
  Transport,
} from "viem";
import { DI } from "../../di.js";
import type { ILogger } from "../../log/index.js";
import type Client from "../Client.js";

export interface ContractArtifact<abi extends Abi = Abi> {
  /**
   * Solidity contract name
   */
  contractType: string;
  abi: abi;
  bytecode: Hex;
}

/**
 * Contract that the liquidator deploys for itself via the public CREATE2 factory
 */
export abstract class DeployableContract<
  TConfig extends CommonSchema = CommonSchema,
> extends BaseDeployableContract {
  @DI.Inject(DI.Config)
  config!: LiqduiatorConfig<TConfig>;

  @DI.Inject(DI.SDK)
  sdk!: OnchainSDK;

  @DI.Inject(DI.Notifier)
  notifier!: INotificationService;

  @DI.Inject(DI.Client)
  client!: Client;

  public readonly logger: ILogger;

  #deployer?: Create2Deployer<Transport, Chain, Account>;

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

  /**
   * Deploys the contract unless it exists, and labels its address with the solidity contract name
   */
  protected async ensureExists<const abi extends Abi>(
    artifact: ContractArtifact<abi>,
    args: ContractConstructorArgs<abi>,
  ): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    // whether `args` is optional depends on the abi, which tsc cannot resolve for a generic one
    const result = await this.deployer.ensureExists({
      abi: artifact.abi,
      bytecode: artifact.bytecode,
      args,
    } as unknown as Create2Parameters<abi, Chain, Account>);
    this.sdk.setAddressLabel(result.address, artifact.contractType);
    return result;
  }

  // created lazily: some contracts are constructed before the wallet client exists
  private get deployer(): Create2Deployer<Transport, Chain, Account> {
    this.#deployer ??= new Create2Deployer(this.sdk, this.client.wallet);
    return this.#deployer;
  }

  protected async onDeployFailed(error: DeployContractError): Promise<void> {
    const reason = formatFailureReason({ reason: error.message });
    this.notifier.alert(`[${this.config.network}] ${reason}`);
  }
}
