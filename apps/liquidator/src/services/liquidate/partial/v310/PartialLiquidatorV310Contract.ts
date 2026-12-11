import { iPartialLiquidatorAbi } from "@gearbox-protocol/liquidator-contracts/abi";
import type {
  DeleverageLiquidatorSchema,
  PartialLiquidatorSchema,
  PartialStrategyPreview,
} from "@gearbox-protocol/liquidator-v2-config";
import { Create2Deployer } from "@gearbox-protocol/sdk/dev";
import type {
  CreditAccountData,
  CreditSuite,
  OptimalPartialLiquidation,
  PriceUpdate,
} from "@gearbox-protocol/sdk/onchain";
import {
  ADDRESS_0X0,
  isVersionRange,
  VERSION_RANGE_310,
} from "@gearbox-protocol/sdk/onchain";
import {
  type Abi,
  type Account,
  type Address,
  type Chain,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  isAddressEqual,
  parseAbi,
  type Transport,
} from "viem";
import { errorAbis } from "../../../../errors/index.js";
import type { LiquidationRequest } from "../../types.js";
import { AbstractPartialLiquidatorContract } from "../AbstractPartialLiquidatorContract.js";
import type { RawPartialLiquidationPreview } from "../types.js";
import { humanizePreviewPartialLiquidation } from "../utils.js";

export interface PartialLiquidatorArtifact {
  /**
   * Solidity contract name
   */
  contractType: string;
  abi: Abi;
  bytecode: Hex;
}

/**
 * Main contract of a partial liquidator for each liquidation mode that uses one
 */
export type PartialLiquidatorArtifacts = Record<
  (PartialLiquidatorSchema | DeleverageLiquidatorSchema)["liquidationMode"],
  PartialLiquidatorArtifact
>;

export default abstract class PartialLiquidatorV310Contract<
  T extends PartialLiquidatorArtifacts,
> extends AbstractPartialLiquidatorContract {
  protected readonly deployer: Create2Deployer<Transport, Chain, Account>;
  /**
   * Main contract for the current liquidation mode
   */
  protected readonly artifact: T[keyof PartialLiquidatorArtifacts];
  #setupComplete = false;

  constructor(name: string, artifacts: T) {
    super(name, 310);
    this.deployer = new Create2Deployer(this.sdk, this.client.wallet);
    this.artifact = artifacts[this.config.liquidationMode];
  }

  public get contractType(): string {
    return this.artifact.contractType;
  }

  public serves(cm: CreditSuite): boolean {
    return isVersionRange(cm.router.version, VERSION_RANGE_310);
  }

  protected async needsRegistration(cm: CreditSuite): Promise<boolean> {
    if (cm.creditFacade.degenNFT !== ADDRESS_0X0) {
      return true;
    }
    // for midas credit managers, this will return midasGatewayAdapter.receiveGreenlist
    const openingCalls = await cm.openingCalls();
    return openingCalls.length > 0;
  }

  /**
   * Registers router, partial liquidation bot and credit manager addresses in liquidator contract if necessary
   */
  protected override async configure(): Promise<void> {
    // call this only once at startup
    // in theory, sdk router can change during runtime
    // but it's very rare thing and it'll be breaking anyway, most likely
    if (!this.#setupComplete) {
      const currentRouter = await this.client.pub.readContract({
        abi: parseAbi(["function router() view returns (address)"]),
        address: this.address,
        functionName: "router",
      });
      const router = this.router;

      if (!isAddressEqual(currentRouter, router)) {
        this.logger.warn(
          `need to update router from ${currentRouter} to ${router}`,
        );
        await this.configureRouterAddress(router);
      }
      this.#setupComplete = true;
    }

    await super.configure();
  }

  public getOptimalLiquidation(
    ca: CreditAccountData,
  ): OptimalPartialLiquidation {
    return this.sdk.liquidations.getOptimalPartialLiquidation(
      ca,
      this.getOptimalHealthFactor(ca),
    );
  }

  public async previewPartialLiquidation(
    ca: CreditAccountData,
    cm: CreditSuite,
    optimalLiquidation: OptimalPartialLiquidation,
    priceUpdates: PriceUpdate[],
  ): Promise<RawPartialLiquidationPreview> {
    this.caLogger(ca).debug(
      humanizePreviewPartialLiquidation(
        cm,
        optimalLiquidation,
        priceUpdates,
        this.config.slippage,
        this.address,
      ),
      "calling previewPartialLiquidation",
    );
    const { result: preview } = await this.client.pub.simulateContract({
      account: ADDRESS_0X0,
      address: this.address,
      abi: [...iPartialLiquidatorAbi, ...errorAbis],
      functionName: "previewPartialLiquidation",
      args: [
        ca.creditManager,
        ca.creditAccount,
        optimalLiquidation.tokenOut,
        optimalLiquidation.optimalAmount,
        optimalLiquidation.flashLoanAmount,
        priceUpdates,
        BigInt(this.config.slippage),
        4n, // TODO: splits
        this.extraData,
      ],
      gas: this.sdk.gasLimit,
    });

    return preview;
  }

  public async partialLiquidateAndConvert(
    account: CreditAccountData,
    preview: PartialStrategyPreview<bigint>,
  ): Promise<LiquidationRequest> {
    const data = encodeFunctionData({
      abi: iPartialLiquidatorAbi,
      functionName: "partialLiquidateAndConvert",
      args: [
        account.creditManager,
        account.creditAccount,
        preview.assetOut,
        preview.amountOut,
        preview.flashLoanAmount,
        preview.priceUpdates,
        preview.calls,
        this.extraData,
      ],
    });
    await this.sdk.simulateCall(this.address, data, {
      account: this.client.account,
      abis: [iPartialLiquidatorAbi, errorAbis],
    });
    this.refreshAfter = 0;
    return { to: this.address, data };
  }

  protected get router(): Address {
    return this.sdk.routerFor(VERSION_RANGE_310).address;
  }

  protected get partialLiquidationBot(): Address {
    if (this.config.liquidationMode === "deleverage") {
      return this.deleverage.bot.address;
    }
    throw new Error(
      "partial liquidation bot is only available in deleverage mode",
    );
  }

  protected get extraData(): Hex {
    return this.config.liquidationMode === "deleverage"
      ? encodeAbiParameters([{ type: "address" }], [this.partialLiquidationBot])
      : "0x0";
  }
}
