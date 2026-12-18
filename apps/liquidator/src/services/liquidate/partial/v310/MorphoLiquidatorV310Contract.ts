import {
  MorphoLiquidator,
  MorphoUnwinder,
} from "@gearbox-protocol/liquidator-contracts/artifacts";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { Address } from "viem";

import PartialLiquidatorV310Contract, {
  type PartialLiquidatorArtifacts,
} from "./PartialLiquidatorV310Contract.js";

const ARTIFACTS = {
  partial: MorphoLiquidator,
  deleverage: MorphoUnwinder,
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
    // constructor(address _owner, address _morpho)
    return this.ensureExists(this.artifact, [this.owner, this.#morpho]);
  }
}
