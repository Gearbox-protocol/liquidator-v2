import { AddressMap, SDKConstruct } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { DI } from "../../../di.js";
import { type ILogger, Logger } from "../../../log/index.js";
import type { DeployReport } from "../DeployReport.js";
import { AAVE_V3_LENDING_POOL, FLASH_MINTERS, MORPHO } from "./constants.js";
import type { IPartialLiquidatorContract } from "./types.js";
import {
  AAVELiquidatorV310Contract,
  AaveFrxUSDLiquidatorV310Contract,
  GHOLiquidatorV310Contract,
  MorphoLiquidatorV310Contract,
  SiloLiquidatorV310Contract,
} from "./v310/index.js";

export class PartialContractsDeployer extends SDKConstruct {
  @Logger("PartialContractsDeployer")
  // @ts-expect-error
  logger!: ILogger;

  @DI.Inject(DI.DeployReport)
  report!: DeployReport;
  /**
   * all contracts that can be used on this network, one instance per on-chain address
   */
  #contracts?: IPartialLiquidatorContract[];
  /**
   * mapping of credit manager address to partial liquidator that serves it
   */
  #liquidatorForCM = new AddressMap<IPartialLiquidatorContract>();

  public async syncState(): Promise<void> {
    await this.#assignCreditManagers();
    // contract without credit managers is not deployed
    for (const contract of new Set(this.#liquidatorForCM.values())) {
      await contract.syncState();
    }
  }

  /**
   * Finds the contract that serves each credit manager not seen before and queues its registration there.
   * Credit managers that no contract serves are checked again on next sync.
   */
  async #assignCreditManagers(): Promise<void> {
    // created once on first sync: contracts need wallet client, which is not available in constructor
    const contracts = this.#createContracts();

    for (const cm of this.sdk.marketRegister.creditManagers) {
      if (this.#liquidatorForCM.has(cm.creditManager.address)) {
        continue;
      }
      this.logger?.debug(
        {
          manager: cm.creditManager.name,
          underlying: cm.sdk.tokensMeta.symbol(cm.underlying),
          facadeVersion: cm.creditFacade.version,
          routerVersion: cm.router.version,
        },
        "looking for partial liquidator contract",
      );
      const serving = contracts.filter(c => c.serves(cm));
      if (serving.length > 1) {
        throw new Error(
          `multiple liquidators found for credit manager ${this.labelAddress(cm.creditManager.address)}: ${serving.map(c => c.name).join(" and ")}`,
        );
      }
      const [liquidator] = serving;

      if (liquidator) {
        await liquidator.queueCreditManagerRegistration(cm);
        this.#liquidatorForCM.upsert(cm.creditManager.address, liquidator);
        this.logger?.debug(
          `will use partial liquidator contract for ${cm.creditManager.name}: ${liquidator.name}`,
        );
      } else {
        this.logger?.warn(
          `could not find partial liquidator contract for ${cm.creditManager.name} (v${cm.creditManager.version})`,
        );
        this.report.recordCreditManager({
          creditManager: cm.creditManager.name,
          address: cm.creditManager.address,
          registration: "unsupported",
        });
      }
    }
  }

  /**
   * On first call, creates one instance for each partial liquidator contract that can be used on this network.
   * Nothing is deployed here, see {@link IPartialLiquidatorContract.syncState}
   */
  #createContracts(): IPartialLiquidatorContract[] {
    if (this.#contracts) {
      return this.#contracts;
    }
    this.#contracts = [];

    const aavePool = AAVE_V3_LENDING_POOL[this.sdk.networkType];
    if (aavePool) {
      this.#contracts.push(new AAVELiquidatorV310Contract(aavePool));
      // AaveFrxUSDLiquidator has mainnet token and curve pool addresses hardcoded
      if (this.sdk.networkType === "Mainnet") {
        this.#contracts.push(new AaveFrxUSDLiquidatorV310Contract(aavePool));
      }
    }

    const flashMinters = FLASH_MINTERS[this.sdk.networkType] ?? {};
    for (const [token, flashMinter] of Object.entries(flashMinters)) {
      this.#contracts.push(new GHOLiquidatorV310Contract(token, flashMinter));
    }

    const morpho = MORPHO[this.sdk.networkType];
    if (morpho) {
      this.#contracts.push(new MorphoLiquidatorV310Contract(morpho));
    }

    if (this.sdk.networkType === "Sonic") {
      this.#contracts.push(new SiloLiquidatorV310Contract());
    }

    return this.#contracts;
  }

  public getLiquidatorForCM(
    cm: Address,
  ): IPartialLiquidatorContract | undefined {
    return this.#liquidatorForCM.get(cm);
  }
}
