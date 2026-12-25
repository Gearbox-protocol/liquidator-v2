import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { ILogger } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { DeployContractError } from "./errors/index.js";
import type { IDeployedContractStatus } from "./health/index.js";

export interface DeployableContractOptions {
  /**
   * Used in logs
   */
  name: string;
  logger?: ILogger;
  /**
   * Throw {@link DeployContractError} instead of recording a failure
   */
  failFast?: boolean;
}

/**
 * Contract that a service deploys for itself via the public CREATE2 factory
 */
export abstract class DeployableContract {
  public readonly name: string;

  readonly #logger?: ILogger;
  readonly #failFast: boolean;
  #address?: Address;
  #deployFailed = false;

  constructor(options: DeployableContractOptions) {
    this.name = options.name;
    this.#logger = options.logger;
    this.#failFast = !!options.failFast;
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
   * Called once, after a failed deploy is recorded and logged
   */
  protected abstract onDeployFailed(error: DeployContractError): Promise<void>;

  /**
   * Tries once; a failure is logged, passed to {@link onDeployFailed} and is not retried until restart
   * @returns whether the contract is deployed
   * @throws {DeployContractError} with `failFast`
   */
  public async ensureDeployed(): Promise<boolean> {
    if (this.isDeployed || this.#deployFailed) {
      return this.isDeployed;
    }
    try {
      const { address, hash } = await this.deploy();
      this.#address = address;
      this.#logger?.info(
        { tag: "deploy" },
        hash
          ? `deployed ${this.name} at ${address}`
          : `${this.name} already deployed at ${address}`,
      );
    } catch (cause) {
      const error = new DeployContractError(this.name, cause);
      if (this.#failFast) {
        throw error;
      }
      this.#deployFailed = true;
      this.#logger?.error(error);
      await this.onDeployFailed(error);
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
