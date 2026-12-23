import type { CreditAccountData } from "@gearbox-protocol/sdk/onchain";
import LiquidationStrategyPartialBase from "./LiquidationStrategyPartialBase.js";
import type { ISetupSnapshot, MakeLiquidatableResult } from "./types.js";

export default class LiquidationStrategyPartial extends LiquidationStrategyPartialBase<"partial"> {
  public readonly kind = "partial" as const;

  public get name(): string {
    return "partial";
  }

  protected async makeLiquidatableUnsafe(
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ): Promise<MakeLiquidatableResult<"partial">> {
    return this.makePartialLiquidatable(ca, snapshot);
  }
}
