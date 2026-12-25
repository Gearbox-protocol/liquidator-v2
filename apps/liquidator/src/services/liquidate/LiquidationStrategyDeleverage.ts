import type {
  DeleverageLiquidatorSchema,
  LiqduiatorConfig,
} from "@gearbox-protocol/liquidator-v2-config";
import { iCreditFacadeMulticallV310Abi } from "@gearbox-protocol/sdk/abi/310/generated";
import {
  type CreditAccountData,
  type MultiCall,
  PERCENTAGE_FACTOR,
} from "@gearbox-protocol/sdk/onchain";
import { encodeFunctionData, parseEther } from "viem";
import { DI } from "../../di.js";
import {
  SetBotPermissionsError,
  TransactionRevertedError,
} from "../../errors/index.js";
import { type ILogger, Logger } from "../../log/index.js";
import { DELEVERAGE_PERMISSIONS } from "../../utils/permissions.js";
import { withImpersonation } from "../../utils/withImpersonation.js";
import type DeleverageService from "../DeleverageService.js";
import LiquidationStrategyPartialBase from "./LiquidationStrategyPartialBase.js";
import type { ISetupSnapshot, MakeLiquidatableResult } from "./types.js";

export default class LiquidationStrategyDeleverage extends LiquidationStrategyPartialBase<"deleverage"> {
  @DI.Inject(DI.Config)
  // @ts-expect-error
  config!: LiqduiatorConfig<DeleverageLiquidatorSchema>;

  @Logger("DeleverageStrategy")
  // @ts-expect-error
  logger!: ILogger;

  @DI.Inject(DI.Deleverage)
  deleverage!: DeleverageService;

  public readonly kind = "deleverage" as const;

  public get name(): string {
    return "deleverage";
  }

  protected async makeLiquidatableUnsafe(
    ca: CreditAccountData,
    snapshot: ISetupSnapshot,
  ): Promise<MakeLiquidatableResult<"deleverage">> {
    // bot permissions below are written after the snapshot that lowering LTs took
    const core = await this.makePartialLiquidatable(ca, snapshot);
    if (this.config.useProductionScanner) {
      this.logger.debug("skipping force-enabling deleverage bot");
      return { ...core, setup: { ...core.setup, botForceEnabled: false } };
    }
    try {
      await this.#setBotPermissions(ca);
    } catch (e) {
      throw new SetBotPermissionsError(e);
    }
    return { ...core, setup: { ...core.setup, botForceEnabled: true } };
  }

  async #setBotPermissions(ca: CreditAccountData): Promise<void> {
    const { creditFacade } = this.sdk.marketRegister.findCreditManager(
      ca.creditManager,
    );

    const addBotCall: MultiCall = {
      target: creditFacade.address,
      callData: encodeFunctionData({
        abi: iCreditFacadeMulticallV310Abi,
        functionName: "setBotPermissions",
        args: [this.deleverage.bot.address, DELEVERAGE_PERMISSIONS],
      }),
    };

    const tx = creditFacade.multicall(ca.creditAccount, [addBotCall]);

    const { anvil } = this.client;
    const receipt = await withImpersonation(
      anvil,
      ca.owner,
      this.logger,
      async () => {
        await anvil.setBalance({
          address: ca.owner,
          value: parseEther("100"),
        });
        const hash = await anvil.sendTransaction({
          account: ca.owner,
          chain: anvil.chain,
          to: tx.to,
          data: tx.callData,
        });
        return anvil.waitForTransactionReceipt({ hash });
      },
    );
    if (receipt.status === "reverted") {
      throw new TransactionRevertedError(receipt);
    }
    this.logger.debug(
      `set bot permissions for account ${ca.creditAccount} in tx ${receipt.transactionHash}`,
    );
  }

  protected override ignoreReservePrices(_ca: CreditAccountData): boolean {
    return false;
  }

  protected override optimisticHF(_ca: CreditAccountData): bigint {
    // TODO: which bot to use?
    const minHF = BigInt(this.deleverage.bot.minHealthFactor);
    return (minHF * 9990n) / PERCENTAGE_FACTOR;
  }
}
