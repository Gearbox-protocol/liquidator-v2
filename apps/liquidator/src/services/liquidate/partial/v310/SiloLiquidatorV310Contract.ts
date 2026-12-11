import {
  siloFlTakerAbi,
  siloLiquidatorAbi,
  siloUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  SiloFLTaker_bytecode,
  SiloLiquidator_bytecode,
  SiloUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import { hexEq } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import { SONIC_USDCE_SILO, SONIC_WS_SILO } from "../constants.js";
import PartialLiquidatorV310Contract, {
  type PartialLiquidatorArtifacts,
} from "./PartialLiquidatorV310Contract.js";

const ARTIFACTS = {
  partial: {
    contractType: "SiloLiquidator",
    abi: siloLiquidatorAbi,
    bytecode: SiloLiquidator_bytecode,
  },
  deleverage: {
    contractType: "SiloUnwinder",
    abi: siloUnwinderAbi,
    bytecode: SiloUnwinder_bytecode,
  },
} satisfies PartialLiquidatorArtifacts;

export class SiloLiquidatorV310Contract extends PartialLiquidatorV310Contract<
  typeof ARTIFACTS
> {
  #siloFLTaker: Address | undefined;

  constructor() {
    super("Silo", ARTIFACTS);
  }

  protected async deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    const { address: siloFLTakerAddr } = await this.deployer.ensureExists({
      abi: siloFlTakerAbi,
      bytecode: SiloFLTaker_bytecode,
      // constructor(address _owner)
      args: [this.owner],
    });
    this.logger.debug(`fl taker address: ${siloFLTakerAddr}`);
    this.#siloFLTaker = siloFLTakerAddr;

    const liquidator = await this.deployer.ensureExists({
      abi: this.artifact.abi,
      bytecode: this.artifact.bytecode,
      // constructor(address _owner, address _siloFLTaker)
      args: [this.owner, this.siloFLTaker],
    });

    // siloFLTaker.setTokenToSilo(tokenTestSuite.addressOf(TOKEN_USDC_e), SONIC_USDCE_SILO);
    // siloFLTaker.setTokenToSilo(tokenTestSuite.addressOf(TOKEN_wS), SONIC_WS_SILO);

    const isAllowed = await this.client.pub.readContract({
      address: this.siloFLTaker,
      abi: siloFlTakerAbi,
      functionName: "allowedFLReceiver",
      args: [liquidator.address],
    });
    this.logger.debug(`checked allowedFLReceiver: ${isAllowed}`);

    if (!isAllowed) {
      const receipt = await this.client.simulateAndWrite({
        address: this.siloFLTaker,
        abi: siloFlTakerAbi,
        functionName: "setAllowedFLReceiver",
        args: [liquidator.address, true],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `SiloFLTaker.setAllowedFLReceiver reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set allowed flashloan receiver on SiloFLTaker ${this.siloFLTaker} to ${liquidator.address} in tx ${receipt.transactionHash}`,
      );
    }

    await this.#setTokenToSilo("USDC.e", SONIC_USDCE_SILO);
    await this.#setTokenToSilo("wS", SONIC_WS_SILO);
    return liquidator;
  }

  async #setTokenToSilo(symbol: string, silo: Address): Promise<void> {
    const token = this.sdk.tokensMeta.mustFindBySymbol(symbol).addr;

    const currentSilo = await this.client.pub.readContract({
      address: this.siloFLTaker,
      abi: siloFlTakerAbi,
      functionName: "tokenToSilo",
      args: [token],
    });
    this.logger.debug(`current silo for ${token} (${symbol}): ${currentSilo}`);

    if (!hexEq(currentSilo, silo)) {
      const receipt = await this.client.simulateAndWrite({
        address: this.siloFLTaker,
        abi: siloFlTakerAbi,
        functionName: "setTokenToSilo",
        args: [token, silo],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `SiloFLTaker.setTokenToSilo(${token}, ${silo}) reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set token ${token} to silo ${silo} on SiloFLTaker ${this.siloFLTaker} in tx ${receipt.transactionHash}`,
      );
    }
  }

  private get siloFLTaker(): Address {
    if (!this.#siloFLTaker) {
      throw new Error("SiloFLTaker is not deployed");
    }
    return this.#siloFLTaker;
  }
}
