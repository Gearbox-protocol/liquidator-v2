import {
  ghoFmTakerAbi,
  ghoLiquidatorAbi,
  ghoUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  GhoFMTaker_bytecode,
  GhoLiquidator_bytecode,
  GhoUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { CreditSuite } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import PartialLiquidatorV310Contract, {
  type PartialLiquidatorArtifacts,
} from "./PartialLiquidatorV310Contract.js";

const ARTIFACTS = {
  partial: {
    contractType: "GhoLiquidator",
    abi: ghoLiquidatorAbi,
    bytecode: GhoLiquidator_bytecode,
  },
  deleverage: {
    contractType: "GhoUnwinder",
    abi: ghoUnwinderAbi,
    bytecode: GhoUnwinder_bytecode,
  },
} satisfies PartialLiquidatorArtifacts;

export class GHOLiquidatorV310Contract extends PartialLiquidatorV310Contract<
  typeof ARTIFACTS
> {
  #token: string;
  #flashMinter: Address;

  /**
   * @param token Symbol of the flash-minted token, which is also the underlying of served credit managers
   * @param flashMinter
   */
  constructor(token: string, flashMinter: Address) {
    super(token, ARTIFACTS);
    this.#token = token;
    this.#flashMinter = flashMinter;
  }

  public override serves(cm: CreditSuite): boolean {
    return (
      super.serves(cm) &&
      this.sdk.tokensMeta.symbol(cm.underlying) === this.#token
    );
  }

  protected async deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    const { address: ghoFMTakerAddr } = await this.deployer.ensureExists({
      abi: ghoFmTakerAbi,
      bytecode: GhoFMTaker_bytecode,
      // constructor(address _owner, address _ghoFlashMinter, address _gho) {
      args: [
        this.owner,
        this.#flashMinter,
        this.sdk.tokensMeta.mustFindBySymbol(this.#token).addr,
      ],
    });

    this.logger.debug(
      {
        address: ghoFMTakerAddr,
        flashMinter: this.#flashMinter,
        router: this.router,
        token: this.#token,
      },
      `ensured GhoFMTaker`,
    );

    const liquidator = await this.deployer.ensureExists({
      abi: this.artifact.abi,
      bytecode: this.artifact.bytecode,
      // constructor(address _owner, address _ghoFlashMinter, address _ghoFMTaker, address _gho)
      args: [
        this.owner,
        this.#flashMinter,
        ghoFMTakerAddr,
        this.sdk.tokensMeta.mustFindBySymbol(this.#token).addr,
      ],
    });

    const isAllowed = await this.client.pub.readContract({
      address: ghoFMTakerAddr,
      abi: ghoFmTakerAbi,
      functionName: "allowedFMReceiver",
      args: [liquidator.address],
    });
    this.logger.debug(`checked allowedFMReceiver: ${isAllowed}`);

    if (!isAllowed) {
      const receipt = await this.client.simulateAndWrite({
        address: ghoFMTakerAddr,
        abi: ghoFmTakerAbi,
        functionName: "setAllowedFMReceiver",
        args: [liquidator.address, true],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `GhoFMTaker.setAllowedFMReceiver reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set allowed flashloan receiver on FMTaker ${ghoFMTakerAddr} to ${liquidator.address} in tx ${receipt.transactionHash}`,
      );
    }

    return liquidator;
  }
}
