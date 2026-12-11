import {
  aaveFlTakerAbi,
  aaveLiquidatorAbi,
  aaveUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  AaveFLTaker_bytecode,
  AaveLiquidator_bytecode,
  AaveUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { CreditSuite } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import PartialLiquidatorV310Contract from "./PartialLiquidatorV310Contract.js";

export class AAVELiquidatorV310Contract extends PartialLiquidatorV310Contract {
  #aavePool: Address;

  constructor(aavePool: Address) {
    super("Aave");
    this.#aavePool = aavePool;
  }

  public override serves(cm: CreditSuite): boolean {
    if (!super.serves(cm)) {
      return false;
    }
    switch (this.sdk.tokensMeta.symbol(cm.underlying)) {
      case "frxUSD":
      case "GHO":
      case "DOLA":
        return false;
      default:
        return true;
    }
  }

  protected async deploy(): Promise<void> {
    const { address: aaveFlTakerAddr } = await this.deployer.ensureExists({
      abi: aaveFlTakerAbi,
      bytecode: AaveFLTaker_bytecode,
      // constructor(address _owner, address _aavePool)
      args: [this.owner, this.#aavePool],
    });
    this.logger.debug(`AaveFLTaker address: ${aaveFlTakerAddr}`);

    const liquidatorAddr =
      this.config.liquidationMode === "deleverage"
        ? await this.#deployUnwinder(aaveFlTakerAddr)
        : await this.#deployLiquidator(aaveFlTakerAddr);

    const isAllowed = await this.client.pub.readContract({
      address: aaveFlTakerAddr,
      abi: aaveFlTakerAbi,
      functionName: "allowedFLReceiver",
      args: [liquidatorAddr],
    });
    this.logger.debug(`allowedFLReceiver check: ${isAllowed}`);

    if (!isAllowed) {
      const receipt = await this.client.simulateAndWrite({
        address: aaveFlTakerAddr,
        abi: aaveFlTakerAbi,
        functionName: "setAllowedFLReceiver",
        args: [liquidatorAddr, true],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `AaveFLTaker.setAllowedFLReceiver reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set allowed flashloan receiver on FLTaker ${aaveFlTakerAddr} to ${liquidatorAddr} in tx ${receipt.transactionHash}`,
      );
    }

    this.address = liquidatorAddr;
  }

  async #deployLiquidator(flTaker: Address): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: aaveLiquidatorAbi,
      bytecode: AaveLiquidator_bytecode,
      // constructor(address _owner, address _aavePool, address _aaveFLTaker)
      args: [this.owner, this.#aavePool, flTaker],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`AaveLiquidator address: ${address}`);
    return address;
  }

  async #deployUnwinder(flTaker: Address): Promise<Address> {
    const { address, hash } = await this.deployer.ensureExists({
      abi: aaveUnwinderAbi,
      bytecode: AaveUnwinder_bytecode,
      // constructor(address _owner, address _aavePool, address _aaveFLTaker)
      args: [this.owner, this.#aavePool, flTaker],
    });
    this.report.recordContract({
      name: this.name,
      address,
      deployed: !!hash,
    });
    this.logger.debug(`AaveUnwinder address: ${address}`);
    return address;
  }
}
