import { SecuritizeLiquidatorHelper } from "@gearbox-protocol/liquidator-contracts/artifacts";
import type { EnsureExistsUsingPublicCreate2ReturnType } from "@gearbox-protocol/sdk/dev";
import { DeployableContract } from "../DeployableContract.js";

export class SecuritizeLiquidatorHelperContract extends DeployableContract {
  constructor() {
    super("SecuritizeLiquidatorHelper");
  }

  public get contractType(): string {
    return SecuritizeLiquidatorHelper.contractType;
  }

  protected deploy(): Promise<EnsureExistsUsingPublicCreate2ReturnType> {
    return this.ensureExists(SecuritizeLiquidatorHelper, []);
  }
}
