import {
  aaveFlTakerAbi,
  aaveFrxUsdLiquidatorAbi,
  aaveFrxUsdUnwinderAbi,
} from "@gearbox-protocol/liquidator-contracts/abi";
import {
  AaveFLTaker_bytecode,
  AaveFrxUSDLiquidator_bytecode,
  AaveFrxUSDUnwinder_bytecode,
} from "@gearbox-protocol/liquidator-contracts/bytecode";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import type { CreditSuite } from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";

import PartialLiquidatorV310Contract, {
  type PartialLiquidatorArtifacts,
} from "./PartialLiquidatorV310Contract.js";

const ARTIFACTS = {
  partial: {
    contractType: "AaveFrxUSDLiquidator",
    abi: aaveFrxUsdLiquidatorAbi,
    bytecode: AaveFrxUSDLiquidator_bytecode,
  },
  deleverage: {
    contractType: "AaveFrxUSDUnwinder",
    abi: aaveFrxUsdUnwinderAbi,
    bytecode: AaveFrxUSDUnwinder_bytecode,
  },
} satisfies PartialLiquidatorArtifacts;

const MAINNET_USDC: Address = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

export class AaveFrxUSDLiquidatorV310Contract extends PartialLiquidatorV310Contract<
  typeof ARTIFACTS
> {
  #aavePool: Address;

  constructor(aavePool: Address) {
    super("frxUSD", ARTIFACTS);
    this.#aavePool = aavePool;
  }

  public override serves(cm: CreditSuite): boolean {
    return (
      super.serves(cm) && this.sdk.tokensMeta.symbol(cm.underlying) === "frxUSD"
    );
  }

  protected override get extraTokens(): Address[] {
    return [MAINNET_USDC];
  }

  protected async deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    const { address: aaveFlTakerAddr } = await this.deployer.ensureExists({
      abi: aaveFlTakerAbi,
      bytecode: AaveFLTaker_bytecode,
      // constructor(address _owner, address _aavePool)
      args: [this.owner, this.#aavePool],
    });
    this.logger.debug(`AaveFLTaker address: ${aaveFlTakerAddr}`);

    const liquidator = await this.deployer.ensureExists({
      abi: this.artifact.abi,
      bytecode: this.artifact.bytecode,
      // constructor(address _owner, address _aavePool, address _aaveFLTaker)
      args: [this.owner, this.#aavePool, aaveFlTakerAddr],
    });

    const isAllowed = await this.client.pub.readContract({
      address: aaveFlTakerAddr,
      abi: aaveFlTakerAbi,
      functionName: "allowedFLReceiver",
      args: [liquidator.address],
    });
    this.logger.debug(`allowedFLReceiver check: ${isAllowed}`);

    if (!isAllowed) {
      const receipt = await this.client.simulateAndWrite({
        address: aaveFlTakerAddr,
        abi: aaveFlTakerAbi,
        functionName: "setAllowedFLReceiver",
        args: [liquidator.address, true],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `AaveFLTaker.setAllowedFLReceiver reverted, tx hash: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `set allowed flashloan receiver on FLTaker ${aaveFlTakerAddr} to ${liquidator.address} in tx ${receipt.transactionHash}`,
      );
    }

    return liquidator;
  }
}
