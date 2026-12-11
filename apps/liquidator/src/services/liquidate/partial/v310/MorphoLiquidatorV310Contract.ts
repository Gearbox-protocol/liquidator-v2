import {
  morphoLiquidatorAbi,
  morphoUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  MorphoLiquidator_bytecode,
  MorphoUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { Address } from "viem";

import PartialLiquidatorV310Contract, {
  type PartialLiquidatorArtifacts,
} from "./PartialLiquidatorV310Contract.js";

const ARTIFACTS = {
  partial: {
    contractType: "MorphoLiquidator",
    abi: morphoLiquidatorAbi,
    bytecode: MorphoLiquidator_bytecode,
  },
  deleverage: {
    contractType: "MorphoUnwinder",
    abi: morphoUnwinderAbi,
    bytecode: MorphoUnwinder_bytecode,
  },
} satisfies PartialLiquidatorArtifacts;

export class MorphoLiquidatorV310Contract extends PartialLiquidatorV310Contract<
  typeof ARTIFACTS
> {
  #morpho: Address;

  constructor(morpho: Address) {
    super("Morpho", ARTIFACTS);
    this.#morpho = morpho;
  }

  protected deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    return this.deployer.ensureExists({
      abi: this.artifact.abi,
      bytecode: this.artifact.bytecode,
      // constructor(address _owner, address _morpho)
      args: [this.owner, this.#morpho],
    });
  }
}
