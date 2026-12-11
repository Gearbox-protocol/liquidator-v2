import {
  morphoLiquidatorAbi,
  morphoUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  MorphoLiquidator_bytecode,
  MorphoUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { Address } from "viem";

import PartialLiquidatorV310Contract from "./PartialLiquidatorV310Contract.js";

export class MorphoLiquidatorV310Contract extends PartialLiquidatorV310Contract {
  #morpho: Address;

  constructor(morpho: Address) {
    super("Morpho");
    this.#morpho = morpho;
  }

  protected async deploy(): Promise<void> {
    const liquidatorAddr =
      this.config.liquidationMode === "deleverage"
        ? await this.#deployUnwinder()
        : await this.#deployLiquidator();

    this.address = liquidatorAddr;
  }

  async #deployLiquidator(): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: morphoLiquidatorAbi,
      bytecode: MorphoLiquidator_bytecode,
      // constructor(address _owner, address _morpho)
      args: [this.owner, this.#morpho],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`MorphoLiquidator address: ${address}`);
    return address;
  }

  async #deployUnwinder(): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: morphoUnwinderAbi,
      bytecode: MorphoUnwinder_bytecode,
      // constructor(address _owner, address _morpho)
      args: [this.owner, this.#morpho],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`MorphoUnwinder address: ${address}`);
    return address;
  }
}
