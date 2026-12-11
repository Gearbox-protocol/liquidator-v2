import { securitizeLiquidatorHelperAbi } from "@gearbox-protocol/liquidator-contracts/abi";
import { SecuritizeLiquidatorHelper_bytecode } from "@gearbox-protocol/liquidator-contracts/bytecode";
import {
  Create2Deployer,
  type EnsureExistsUsingPublicCreate2ReturnType,
} from "@gearbox-protocol/sdk/dev";
import type { OnchainSDK } from "@gearbox-protocol/sdk/onchain";
import { DI } from "../../../di.js";
import type Client from "../../Client.js";
import { DeployableContract } from "../DeployableContract.js";

export class SecuritizeLiquidatorHelperContract extends DeployableContract {
  @DI.Inject(DI.SDK)
  sdk!: OnchainSDK;

  @DI.Inject(DI.Client)
  client!: Client;

  constructor() {
    super("SecuritizeLiquidatorHelper");
  }

  public get contractType(): string {
    return "SecuritizeLiquidatorHelper";
  }

  protected deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    // created here and not in constructor: the strategy constructs this contract before the wallet client exists
    const deployer = new Create2Deployer(this.sdk, this.client.wallet);
    return deployer.ensureExists({
      abi: securitizeLiquidatorHelperAbi,
      bytecode: SecuritizeLiquidatorHelper_bytecode,
      args: [],
    });
  }
}
