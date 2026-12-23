import type {
  LiquidationStrategyKind,
  StrategyPreviews,
} from "@gearbox-protocol/liquidator-v2-config";
import type {
  CreditAccountData,
  OnchainSDK,
} from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { PrepareLiquidationError } from "../../errors/PrepareLiquidationError.js";
import { PreviewLiquidationError } from "../../errors/PreviewLiquidationError.js";
import { SetupLiquidationError } from "../../errors/SetupLiquidationError.js";
import { SimulateLiquidationError } from "../../errors/SimulateLiquidationError.js";
import type { ILogger } from "../../log/index.js";
import type {
  ILiquidationStrategy,
  ISetupSnapshot,
  LiquidationRequest,
  MakeLiquidatableResult,
} from "./types.js";

/**
 * Base of all liquidation strategies: each public phase method runs its `*Unsafe`
 * counterpart and wraps whatever it throws, once, in the error of the phase
 */
export default abstract class AbstractLiquidationStrategy<
  K extends LiquidationStrategyKind,
> implements ILiquidationStrategy<K>
{
  protected abstract sdk: OnchainSDK;
  public abstract logger: ILogger;
  public abstract readonly name: string;
  public abstract readonly kind: K;
  public abstract readonly premiumReceiver: Address;

  /**
   * What the strategy previews, starts the message of a failed preview, e.g. `Partial liquidation`
   */
  protected abstract readonly title: string;

  public abstract launch(): Promise<void>;
  public abstract syncState(blockNumber: bigint): Promise<void>;
  public abstract isApplicable(
    ca: CreditAccountData,
    optimistic: boolean,
  ): boolean;

  public async makeLiquidatable(
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ): Promise<MakeLiquidatableResult<K>> {
    try {
      return await this.makeLiquidatableUnsafe(ca, snapshot);
    } catch (e) {
      throw new SetupLiquidationError(e);
    }
  }

  public async preview(
    ca: CreditAccountData,
  ): Promise<StrategyPreviews<bigint>[K]> {
    try {
      return await this.previewUnsafe(ca);
    } catch (e) {
      throw new PreviewLiquidationError(this.title, e);
    }
  }

  public async prepare(
    ca: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
  ): Promise<void> {
    try {
      await this.prepareUnsafe(ca, preview);
    } catch (e) {
      throw new PrepareLiquidationError(e);
    }
  }

  public async simulate(
    ca: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
  ): Promise<LiquidationRequest> {
    try {
      return await this.simulateUnsafe(ca, preview);
    } catch (e) {
      throw new SimulateLiquidationError(e);
    }
  }

  protected abstract makeLiquidatableUnsafe(
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ): Promise<MakeLiquidatableResult<K>>;

  protected abstract previewUnsafe(
    ca: CreditAccountData,
  ): Promise<StrategyPreviews<bigint>[K]>;

  protected async prepareUnsafe(
    _ca: CreditAccountData,
    _preview: StrategyPreviews<bigint>[K],
  ): Promise<void> {}

  protected abstract simulateUnsafe(
    ca: CreditAccountData,
    preview: StrategyPreviews<bigint>[K],
  ): Promise<LiquidationRequest>;

  /**
   * Symbol of the token for error messages, or its label when the sdk does not know it
   */
  protected tokenSymbol(token: Address): string {
    return (
      this.sdk.tokensMeta.get(token)?.symbol ?? this.sdk.labelAddress(token)
    );
  }
}
