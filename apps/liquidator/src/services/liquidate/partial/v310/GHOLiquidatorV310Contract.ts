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
import type { CreditSuite } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import PartialLiquidatorV310Contract from "./PartialLiquidatorV310Contract.js";

export class GHOLiquidatorV310Contract extends PartialLiquidatorV310Contract {
  #token: string;
  #flashMinter: Address;

  /**
   * @param token Symbol of the flash-minted token, which is also the underlying of served credit managers
   * @param flashMinter
   */
  constructor(token: string, flashMinter: Address) {
    super(token);
    this.#token = token;
    this.#flashMinter = flashMinter;
  }

  public override serves(cm: CreditSuite): boolean {
    return (
      super.serves(cm) &&
      this.sdk.tokensMeta.symbol(cm.underlying) === this.#token
    );
  }

  protected async deploy(): Promise<void> {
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

    const liquidatorAddr =
      this.config.liquidationMode === "deleverage"
        ? await this.#deployUnwinder(ghoFMTakerAddr)
        : await this.#deployLiquidator(ghoFMTakerAddr);

    const isAllowed = await this.client.pub.readContract({
      address: ghoFMTakerAddr,
      abi: ghoFmTakerAbi,
      functionName: "allowedFMReceiver",
      args: [liquidatorAddr],
    });
    this.logger.debug(`checked allowedFMReceiver: ${isAllowed}`);

    if (!isAllowed) {
      const receipt = await this.client.simulateAndWrite({
        address: ghoFMTakerAddr,
        abi: ghoFmTakerAbi,
        functionName: "setAllowedFMReceiver",
        args: [liquidatorAddr, true],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `GhoFMTaker.setAllowedFMReceiver reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set allowed flashloan receiver on FMTaker ${ghoFMTakerAddr} to ${liquidatorAddr} in tx ${receipt.transactionHash}`,
      );
    }

    this.address = liquidatorAddr;
  }

  async #deployLiquidator(ghoFMTaker: Address): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: ghoLiquidatorAbi,
      bytecode: GhoLiquidator_bytecode,
      // constructor(address _owner, address _ghoFlashMinter, address _ghoFMTaker, address _gho)
      args: [
        this.owner,
        this.#flashMinter,
        ghoFMTaker,
        this.sdk.tokensMeta.mustFindBySymbol(this.#token).addr,
      ],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`ensured GHOLiquidator at ${address}`);
    return address;
  }

  async #deployUnwinder(ghoFMTaker: Address): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: ghoUnwinderAbi,
      bytecode: GhoUnwinder_bytecode,
      // constructor(address _owner, address _ghoFlashMinter, address _ghoFMTaker, address _gho)
      args: [
        this.owner,
        this.#flashMinter,
        ghoFMTaker,
        this.sdk.tokensMeta.mustFindBySymbol(this.#token).addr,
      ],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`ensured GhoUnwinder at ${address}`);
    return address;
  }
}
