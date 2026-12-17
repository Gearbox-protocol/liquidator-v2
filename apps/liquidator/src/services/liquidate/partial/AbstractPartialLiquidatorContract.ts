import type {
  HealthStatusCode,
  IPartialContractStatus,
  ITokenBalance,
} from "@gearbox-protocol/cli-utils";
import type {
  DeleverageLiquidatorSchema,
  PartialLiquidatorSchema,
  PartialStrategyPreview,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  openingSignatureParams,
  signatureDegenNFTAbi,
} from "@gearbox-protocol/sdk/abi/signatureDegenNFT";
import {
  DEFAULT_MIDAS_ADMIN,
  greenlistMidasGateway,
} from "@gearbox-protocol/sdk/dev";
import { requestOpeningData } from "@gearbox-protocol/sdk/offchain";
import type {
  CreditAccountData,
  CreditSuite,
  OnchainSDK,
  OptimalPartialLiquidation,
  PriceUpdate,
} from "@gearbox-protocol/sdk/onchain";
import {
  ADDRESS_0X0,
  AddressMap,
  AddressSet,
  DEGEN_NFT_SIGNATURE,
  MidasDegenNFT,
  MidasIssuanceVaultAdapterContract,
} from "@gearbox-protocol/sdk/onchain";
import type { Address } from "viem";
import { decodeAbiParameters, erc20Abi, isAddressEqual, parseAbi } from "viem";
import { DI } from "../../../di.js";
import type { ILogger } from "../../../log/index.js";
import type Client from "../../Client.js";
import type {
  CreditAccountWhitelist,
  WhitelistItem,
} from "../../CreditAccountWhitelist.js";
import type DeleverageService from "../../DeleverageService.js";
import { DeployableContract } from "../DeployableContract.js";
import type { LiquidationRequest } from "../types.js";
import type {
  IPartialLiquidatorContract,
  RawPartialLiquidationPreview,
} from "./types.js";

const MGLOBAL_MTOKEN: Address = "0x7433806912Eae67919e66aea853d46Fa0aef98A8";

const REFRESH_INTERVAL = 60 * 60 * 1000;

const abstractLiquidatorAbi = parseAbi([
  "function cmToCA(address creditManager) view returns (address creditAccount)",
]);

interface ServedCreditManager {
  suite: CreditSuite;
  /**
   * `cmToCA` as last read, zero address while there is no account
   */
  conversionAccount: Address;
  /**
   * Registration in the contract is needed and was not attempted yet
   */
  pending: boolean;
  registrationFailed: boolean;
}

export abstract class AbstractPartialLiquidatorContract
  extends DeployableContract<
    PartialLiquidatorSchema | DeleverageLiquidatorSchema
  >
  implements IPartialLiquidatorContract
{
  @DI.Inject(DI.SDK)
  sdk!: OnchainSDK;

  @DI.Inject(DI.Client)
  client!: Client;

  @DI.Inject(DI.Deleverage)
  deleverage!: DeleverageService;

  @DI.Inject(DI.Whitelist)
  whitelist!: CreditAccountWhitelist;

  public readonly version: number;

  #creditManagers = new AddressMap<ServedCreditManager>();
  #balances: ITokenBalance[] = [];
  /**
   * Time after which `syncState` reads conversion accounts and balances again, zero when the read is due
   */
  protected refreshAfter = 0;

  constructor(name: string, version: number) {
    super(`${name} V${version}`);
    this.version = version;
  }

  /**
   * Whether credit manager's accounts are liquidated via this contract
   */
  public abstract serves(cm: CreditSuite): boolean;

  /**
   * Whether the credit manager must be registered in the contract before its accounts can be liquidated
   */
  protected abstract needsRegistration(cm: CreditSuite): Promise<boolean>;

  public async addCreditManager(cm: CreditSuite): Promise<void> {
    const { address, name } = cm.creditManager;
    const pending = await this.needsRegistration(cm);
    this.#creditManagers.upsert(address, {
      suite: cm,
      conversionAccount: ADDRESS_0X0,
      pending,
      registrationFailed: false,
    });
    if (pending) {
      this.logger.debug(`queued credit manager ${name} (${address})`);
    }
  }

  public async syncState(): Promise<Address[]> {
    if (!(await this.ensureDeployed())) {
      return [];
    }
    const failed = await this.configure();
    if (!this.config.optimistic && Date.now() >= this.refreshAfter) {
      await this.#refresh();
    }
    return failed;
  }

  public get status(): IPartialContractStatus {
    return {
      ...this.deployStatus,
      balances: this.#balances,
      creditManagers: this.#creditManagers.values().map(cm => {
        const { address } = cm.suite.creditManager;
        let status: HealthStatusCode = "healthy";
        if (this.#registrationFailed(cm)) {
          status = this.#whitelistItem(address) ? "warning" : "alert";
        }
        return {
          address,
          registered: {
            value: cm.conversionAccount !== ADDRESS_0X0,
            status,
          },
        };
      }),
    };
  }

  /**
   * Registers credit manager addresses in liquidator contract if necessary
   * Can be called multiple times, each time processes pending credit managers
   * @returns addresses of processed credit managers whose registration failed and that are not whitelisted
   */
  protected async configure(): Promise<Address[]> {
    const pending = this.#creditManagers.values().filter(cm => cm.pending);
    if (pending.length === 0) {
      return [];
    }
    const accounts = await this.client.pub.multicall({
      allowFailure: false,
      contracts: pending.map(cm =>
        this.#conversionAccount(cm.suite.creditManager.address),
      ),
    });
    this.logger.debug(`loaded ${accounts.length} liquidator credit accounts`);

    const failed: Address[] = [];
    for (const [i, cm] of pending.entries()) {
      const { address, name } = cm.suite.creditManager;
      cm.conversionAccount = accounts[i];
      try {
        if (cm.conversionAccount === ADDRESS_0X0) {
          // liquidator contract must be greenlisted before it opens the conversion account
          await this.#workaroundMGLOBAL(cm.suite, this.address);
          await this.#registerCM(cm);
        } else {
          this.logger.info(
            { tag: "deploy" },
            `${name} already registered in ${this.name} (${this.address}) with conversion account ${cm.conversionAccount}`,
          );
        }
        // now greenlist conversion account for mGLOBAL
        await this.#workaroundMGLOBAL(cm.suite);
      } catch (e) {
        cm.registrationFailed = true;
        this.logger.error(
          { tag: "deploy" },
          `failed to configure ${name} in ${this.name} (${this.address}): ${e}`,
        );
      } finally {
        cm.pending = false;
      }
      if (this.#registrationFailed(cm) && !this.#whitelistItem(address)) {
        failed.push(address);
      }
    }

    this.logger.debug(`configured ${pending.length} credit managers`);
    return failed;
  }

  /**
   * Whether the credit manager has no conversion account because its registration failed
   */
  #registrationFailed(cm: ServedCreditManager): boolean {
    return cm.registrationFailed && cm.conversionAccount === ADDRESS_0X0;
  }

  #whitelistItem(address: Address): WhitelistItem | undefined {
    return (
      this.whitelist.has(address, "hard") ?? this.whitelist.has(address, "soft")
    );
  }

  protected async configureRouterAddress(router: Address): Promise<void> {
    const receipt = await this.client.simulateAndWrite({
      abi: parseAbi(["function setRouter(address newRouter)"]),
      address: this.address,
      functionName: "setRouter",
      args: [router],
    });
    if (receipt.status === "reverted") {
      throw new Error(
        `PartialLiquidator.setRouter(${router}) tx ${receipt.transactionHash} reverted`,
      );
    }
    this.logger.debug(
      `set router to ${router} in tx ${receipt.transactionHash}`,
    );
  }

  /**
   * Reads conversion accounts of credit managers and token balances of the contract in one multicall.
   * On failure logs a warning and keeps the previous values until the next trigger.
   */
  async #refresh(): Promise<void> {
    this.refreshAfter = Date.now() + REFRESH_INTERVAL;
    const creditManagers = this.#creditManagers.values();
    const tokens = new AddressSet([
      ...creditManagers.map(cm => cm.suite.underlying),
      ...this.extraTokens,
    ]).asArray();
    try {
      const results = await this.client.pub.multicall({
        allowFailure: false,
        contracts: [
          ...creditManagers.map(cm =>
            this.#conversionAccount(cm.suite.creditManager.address),
          ),
          ...tokens.map(
            token =>
              ({
                abi: erc20Abi,
                address: token,
                functionName: "balanceOf",
                args: [this.address],
              }) as const,
          ),
        ],
      });
      const balances = tokens.map((token, i) => ({
        token,
        symbol: this.sdk.tokensMeta.symbol(token),
        decimals: this.sdk.tokensMeta.decimals(token),
        balance: results[creditManagers.length + i] as bigint,
      }));
      for (const [i, cm] of creditManagers.entries()) {
        cm.conversionAccount = results[i] as Address;
      }
      this.#balances = balances;
    } catch (e) {
      this.logger.warn(e, "failed to read conversion accounts and balances");
    }
  }

  #conversionAccount(creditManager: Address) {
    return {
      abi: abstractLiquidatorAbi,
      address: this.address,
      functionName: "cmToCA",
      args: [creditManager],
    } as const;
  }

  /**
   * Approves opening on signature degen NFT if necessary, sends `registerCM` and records the outcome on the credit manager.
   * A failed registration is logged and not retried until restart.
   */
  async #registerCM(cm: ServedCreditManager): Promise<void> {
    const { address, name } = cm.suite.creditManager;
    try {
      await this.#approveOpening(cm.suite);
      const openingCalls = await cm.suite.openingCalls();
      this.logger.debug(
        `need to register credit manager ${name} (${address}) with ${openingCalls.length} opening calls`,
      );
      const receipt = await this.client.simulateAndWrite({
        abi: parseAbi([
          "function registerCM(address creditManager, (address target, bytes callData)[] openingCalls)",
        ]),
        address: this.address,
        functionName: "registerCM",
        args: [address, openingCalls],
      });
      if (receipt.status === "reverted") {
        throw new Error(
          `Liquidator.registerCM(${address}) reverted: ${receipt.transactionHash}`,
        );
      }
      this.logger.debug(
        `registered credit manager ${name} (${address}) in tx ${receipt.transactionHash}`,
      );
    } catch (e) {
      cm.registrationFailed = true;
      this.logger.error(
        { tag: "deploy" },
        `failed to register ${name} in ${this.name} (${this.address}): ${e}`,
      );
      return;
    }
    cm.conversionAccount = await this.client.pub.readContract(
      this.#conversionAccount(address),
    );
    this.refreshAfter = 0;
    this.logger.info(
      { tag: "deploy" },
      `registered ${name} in ${this.name} (${this.address}) with conversion account ${cm.conversionAccount}`,
    );
  }

  /**
   * If credit facade has signature degen NFT, sends `approveOpening` to it,
   * so that this contract can open its conversion account in `registerCM`
   */
  async #approveOpening(cm: CreditSuite): Promise<void> {
    const { address, name } = cm.creditManager;
    const { degenNFT } = cm.creditFacade;
    if (!degenNFT) {
      return;
    }
    const type = degenNFT.contractType ?? (await degenNFT.loadContractType());
    if (type !== DEGEN_NFT_SIGNATURE) {
      return;
    }
    this.logger.debug(
      `requesting opening signatures for ${name} (${address}) on signature degen NFT ${degenNFT.address}`,
    );
    const degenNFTData = await requestOpeningData(
      {
        chainId: this.sdk.chainId,
        creditManager: address,
        accountOwner: this.address,
      },
      this.config.openingSignerUrl,
    );
    const tx = await this.sdk.accounts.approveOpening({
      creditManager: address,
      accountOwner: this.address,
      degenNFTData,
    });
    const receipt = await this.client.simulateAndWrite({
      abi: signatureDegenNFTAbi,
      address: tx.to,
      functionName: "approveOpening",
      args: decodeAbiParameters(openingSignatureParams, degenNFTData),
    });
    if (receipt.status === "reverted") {
      throw new Error(
        `SignatureDegenNFT.approveOpening reverted: ${receipt.transactionHash}`,
      );
    }
    this.logger.info(
      { tag: "deploy" },
      `approved opening for ${name} (${address}) on degen NFT ${tx.to} in tx ${receipt.transactionHash}`,
    );
  }

  /**
   * TODO: TO BE REMOVED
   * Greenlists investor for mGLOBAL.
   *
   * @param investor Address to greenlist. Defaults to this liquidator's conversion account in `cm`.
   */
  async #workaroundMGLOBAL(cm: CreditSuite, investor?: Address): Promise<void> {
    if (!this.config.optimistic) {
      return;
    }
    const isMGlobal = cm.creditManager.adapters
      .values()
      .some(
        adapter =>
          adapter instanceof MidasIssuanceVaultAdapterContract &&
          isAddressEqual(adapter.mToken, MGLOBAL_MTOKEN),
      );
    if (!isMGlobal) {
      return;
    }
    const { address, name } = cm.creditManager;
    try {
      investor ??= await this.client.pub.readContract(
        this.#conversionAccount(address),
      );
      if (isAddressEqual(investor, ADDRESS_0X0)) {
        this.logger.debug(
          `no conversion account for ${name} (${address}), skipping mGLOBAL greenlist`,
        );
        return;
      }
      const nft = await cm.degenNFT();
      if (!(nft instanceof MidasDegenNFT)) {
        throw new Error(
          `mGLOBAL credit manager ${name} (${address}) has no Midas degen NFT`,
        );
      }
      await greenlistMidasGateway({
        anvil: this.client.anvil,
        investor,
        admin: DEFAULT_MIDAS_ADMIN,
        gateway: nft.gateway,
        logger: this.logger,
      });
      this.logger.debug(
        `greenlisted ${investor} on mGLOBAL gateway ${nft.gateway}`,
      );
    } catch (e) {
      this.logger.error(
        `mGLOBAL workaround failed for credit manager ${name} (${address}): ${e}`,
      );
    }
  }

  public abstract getOptimalLiquidation(
    ca: CreditAccountData,
  ): OptimalPartialLiquidation;

  public abstract previewPartialLiquidation(
    ca: CreditAccountData,
    cm: CreditSuite,
    optimalLiquidation: OptimalPartialLiquidation,
    priceUpdates: PriceUpdate[],
  ): Promise<RawPartialLiquidationPreview>;

  public abstract partialLiquidateAndConvert(
    account: CreditAccountData,
    preview: PartialStrategyPreview<bigint>,
  ): Promise<LiquidationRequest>;

  /**
   * Tokens other than underlyings of credit managers that can accumulate on the contract
   */
  protected get extraTokens(): Address[] {
    return [];
  }

  /**
   * Returns partial liquidation bot, or deleverage bot
   */
  protected abstract get partialLiquidationBot(): Address;

  /**
   * Returns HF that credit account should have after deleverage or partial liquidation
   * @param ca
   * @returns
   */
  protected getOptimalHealthFactor(ca: CreditAccountData): bigint {
    if (this.config.liquidationMode === "partial") {
      let hf = this.config.targetPartialHF;
      for (const t of this.config.calculatePartialHF ?? []) {
        if (ca.underlying === t) {
          hf = this.sdk.marketRegister
            .findCreditManager(ca.creditManager)
            .optimalHFForPartialLiquidation(ca);
          break;
        }
      }
      this.caLogger(ca).debug(`optimal HF is ${hf}`);
      return hf;
    } else if (this.config.liquidationMode === "deleverage") {
      const minHealthFactor = BigInt(this.deleverage.bot.minHealthFactor);
      const maxHealthFactor = BigInt(this.deleverage.bot.maxHealthFactor);
      const optimalHF = maxHealthFactor - 100n;
      return optimalHF <= minHealthFactor
        ? (minHealthFactor + maxHealthFactor) / 2n
        : optimalHF;
    }
    throw new Error("invalid liquidation mode");
  }

  protected get owner(): Address {
    return this.client.wallet.account.address;
  }

  protected caLogger(ca: CreditAccountData): ILogger {
    const cm = this.sdk.marketRegister.findCreditManager(ca.creditManager);
    return this.logger.child({
      account: ca.creditAccount,
      borrower: ca.owner,
      manager: cm.name,
      hf: ca.healthFactor,
    });
  }
}
