import { nextTick } from "node:process";
import {
  type HealthStatusValue,
  type INotificationService,
  LiquidatorError,
} from "@gearbox-protocol/cli-utils";
import type { Config } from "@gearbox-protocol/liquidator-v2-config";
import type {
  AnvilClient,
  AnvilNodeInfo,
  RevolverTransportValue,
} from "@gearbox-protocol/sdk/dev";
import { createAnvilClient } from "@gearbox-protocol/sdk/dev";
import {
  chains,
  formatBN,
  PERCENTAGE_FACTOR,
} from "@gearbox-protocol/sdk/onchain";
import type { Abi } from "abitype";
import type {
  Account,
  Address,
  Chain,
  ContractFunctionArgs,
  ContractFunctionName,
  Hex,
  LocalAccount,
  PublicClient,
  SimulateContractParameters,
  TransactionReceipt,
  Transport,
  WalletClient,
} from "viem";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  formatEther,
  http,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { DI } from "../di.js";
import { errorAbis } from "../errors/abis.js";
import { ReceiptLookupError } from "../errors/ReceiptLookupError.js";
import { ReceiptTimeoutError } from "../errors/ReceiptTimeoutError.js";
import { TransactionRevertedError } from "../errors/TransactionRevertedError.js";
import { TransactionSubmissionError } from "../errors/TransactionSubmissionError.js";
import { type ILogger, Logger } from "../log/index.js";
import type { LiquidationRequest } from "./liquidate/types.js";
import { LowBalanceNotification } from "./notifier/index.js";

const GAS_X = 5000n;

// Multipliers used to inflate the estimated gas price so that transactions
// are mined quickly. Kept in one place so that the balance check and the
// liquidation flow agree on what "current gas price" means.
const MAX_FEE_MULTIPLIER = 2n;
const PRIORITY_FEE_MULTIPLIER = 10n;

const BALANCE_CHECK_INTERVAL = 60 * 60 * 1000;

@DI.Injectable(DI.Client)
export default class Client {
  @DI.Inject(DI.Config)
  config!: Config;

  @DI.Inject(DI.Notifier)
  notifier!: INotificationService;

  @DI.Inject(DI.Transport)
  transport!: Transport<"revolver", RevolverTransportValue>;

  @Logger("Client")
  public logger!: ILogger;

  #anvilInfo: AnvilNodeInfo | null = null;

  #publicClient?: PublicClient;

  #walletClient?: WalletClient<Transport, Chain, Account, undefined>;

  #testClient?: AnvilClient;

  #balance?: HealthStatusValue<bigint>;

  #gasFees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint } = {};

  #balanceInterval?: NodeJS.Timeout;

  public async launch(): Promise<void> {
    const { chainId, network, optimistic, pollingInterval } = this.config;
    const chain = defineChain({
      ...chains[network],
      id: chainId,
    });

    this.#publicClient = createPublicClient({
      cacheTime: 0,
      chain,
      transport: this.transport,
      pollingInterval: optimistic ? 25 : pollingInterval,
    });
    try {
      const url = this.config.jsonRpcProviders?.[0]?.value;
      if (url) {
        this.#testClient = createAnvilClient({
          transport: http(url, {
            timeout: 240_000,
            retryCount: 10,
            batch: false,
          }),
          chain,
          cacheTime: 0,
          pollingInterval: 25,
        });
        this.#anvilInfo = await this.#testClient.anvilNodeInfo();
      }
    } catch {}
    this.#walletClient = createWalletClient({
      account: await this.#resolveAccount(),
      chain,
      transport: this.transport,
      pollingInterval: optimistic ? 25 : undefined,
    });
    if (this.#anvilInfo) {
      this.logger.debug(`running on anvil, fork block: ${this.anvilForkBlock}`);
    } else {
      this.logger.debug("running on real rpc");
    }
    await this.#checkBalance();
    if (this.config.optimistic) {
      this.#gasFees = await this.pub.estimateFeesPerGas();
      this.logger.debug(this.#gasFees, "optimistic gas fees");
    } else {
      this.#balanceInterval = setInterval(() => {
        this.#checkBalance().catch(e => {
          this.logger.warn(e, "periodic balance check failed");
        });
      }, BALANCE_CHECK_INTERVAL);
    }
  }

  public async stop(): Promise<void> {
    clearInterval(this.#balanceInterval);
  }

  async #resolveAccount(): Promise<Account> {
    const { optimistic, privateKey, liquidatorAddress } = this.config;
    if (!optimistic) {
      // production path
      if (!privateKey) {
        throw new Error("PRIVATE_KEY is required in non-optimistic mode");
      }
      if (liquidatorAddress) {
        throw new Error(
          "LIQUIDATOR_ADDRESS is only allowed in optimistic mode",
        );
      }
      const account = privateKeyToAccount(privateKey.value);
      this.logger.info(
        `production mode: using local account ${account.address} derived from private key`,
      );
      return account;
    }
    // optimistic path
    if (privateKey) {
      throw new Error(
        "PRIVATE_KEY must not be set in optimistic mode, use LIQUIDATOR_ADDRESS to choose the sender",
      );
    }
    if (!liquidatorAddress) {
      throw new Error("LIQUIDATOR_ADDRESS is required in optimistic mode");
    }
    if (!this.#testClient || !this.#anvilInfo) {
      throw new Error(
        "optimistic mode requires anvil as first json rpc provider",
      );
    }
    // impersonate once for the whole run; strategies only ever
    // stop-impersonating borrower addresses, so no conflict.
    // Funding this address on the fork is the anvil runner's job, not ours
    await this.#testClient.impersonateAccount({ address: liquidatorAddress });
    this.logger.info(
      `optimistic mode: impersonating ${liquidatorAddress} as liquidator`,
    );
    return { address: liquidatorAddress, type: "json-rpc" };
  }

  /**
   * Sends the liquidation transaction or a transaction it depends on (e.g. an
   * ERC-20 approval), inflating gas fees so that it does not stall the run.
   * @param request
   * @throws {TransactionSubmissionError} the transaction was not submitted
   * @throws {ReceiptTimeoutError} the transaction was submitted, but its receipt did not arrive in time
   * @throws {ReceiptLookupError} the transaction was submitted, but its receipt could not be fetched
   * @throws {TransactionRevertedError} the transaction was mined and reverted
   */
  public async sendTx(
    request: LiquidationRequest,
  ): Promise<TransactionReceipt> {
    if (this.config.dryRun && !this.config.optimistic) {
      throw new Error("dry run mode");
    }
    let hash: Hex;
    try {
      hash = await this.#send(request);
    } catch (e) {
      throw new TransactionSubmissionError(e);
    }
    const receipt = await this.#waitForTransactionReceipt(hash);
    if (!this.config.optimistic) {
      nextTick(() => {
        this.#checkBalance().catch(() => {});
      });
    }
    if (receipt.status === "reverted") {
      throw new TransactionRevertedError(receipt);
    }
    return receipt;
  }

  async #send(request: LiquidationRequest): Promise<Hex> {
    const req = await this.wallet.prepareTransactionRequest({
      ...this.#gasFees,
      ...request,
    } as Parameters<typeof this.wallet.prepareTransactionRequest>[0]);
    const { gas, maxFeePerGas, maxPriorityFeePerGas } = req;
    if (maxPriorityFeePerGas && maxFeePerGas) {
      req.maxPriorityFeePerGas = PRIORITY_FEE_MULTIPLIER * maxPriorityFeePerGas;
      req.maxFeePerGas =
        MAX_FEE_MULTIPLIER * maxFeePerGas + req.maxPriorityFeePerGas;
      // eth_fillTransaction reports the effective gasPrice even for type-2 txs;
      // nodes reject a request carrying both fee styles
      (req as { gasPrice?: bigint }).gasPrice = undefined;
    }
    if (gas) {
      req.gas = (gas * (GAS_X + PERCENTAGE_FACTOR)) / PERCENTAGE_FACTOR;
    }
    const txCost = req.gas * req.maxFeePerGas + (req.value ?? 0n);
    this.logger.debug(
      {
        maxFeePerGas: req.maxFeePerGas,
        maxPriorityFeePerGas: req.maxPriorityFeePerGas,
        gas: req.gas,
        txCost,
      },
      `increase gas fees`,
    );

    if (this.#balance && txCost > this.#balance.value) {
      this.logger.warn(
        {
          txCost,
          balance: this.#balance.value,
        },
        `transaction cost ${formatBN(txCost, 18)} exceeds balance (${formatBN(this.#balance.value, 18)} ETH)`,
      );
    }

    let hash: Hex;
    if (this.account.type === "json-rpc") {
      // optimistic only: anvil accepts unsigned txs from impersonated senders
      this.logger.debug(
        "sending unsigned transaction from impersonated account",
      );
      hash = await this.wallet.sendTransaction(req);
    } else {
      // production path: sign locally and send raw transaction
      this.logger.debug(
        "signing and sending raw transaction with local account",
      );
      const wallet = this.wallet as WalletClient<
        Transport,
        Chain,
        LocalAccount,
        undefined
      >;
      const serializedTransaction = await wallet.signTransaction(req);
      hash = await wallet.sendRawTransaction({
        serializedTransaction,
      });
    }
    const { data: _data, to, value, account, ...params } = req;
    this.logger.debug({ hash, ...params }, "sent transaction");
    return hash;
  }

  /**
   * Simulates the call, then sends it as a transaction
   * @throws a simulation error when the call fails in simulation; otherwise the errors of {@link sendTx}
   */
  public async simulateAndWrite<
    const abi extends Abi | readonly unknown[],
    functionName extends ContractFunctionName<abi, "nonpayable" | "payable">,
    args extends ContractFunctionArgs<
      abi,
      "nonpayable" | "payable",
      functionName
    >,
  >(
    args: SimulateContractParameters<
      abi,
      functionName,
      args,
      undefined,
      undefined,
      Address | undefined
    >,
  ): Promise<TransactionReceipt> {
    if (args.account && !this.config.optimistic) {
      throw new Error(`not allowed to override account in non-optimistic mode`);
    }
    const account = args.account ?? this.account;
    const { request } = await this.pub.simulateContract<
      abi,
      functionName,
      args,
      undefined,
      Address
    >({
      ...args,
      abi: [...args.abi, ...errorAbis],
      account,
    });
    let hash: Hex;
    try {
      hash = await this.wallet.writeContract(
        request as Parameters<typeof this.wallet.writeContract>[0],
      );
    } catch (e) {
      throw new TransactionSubmissionError(e);
    }
    const receipt = await this.#waitForTransactionReceipt(hash);
    if (receipt.status === "reverted") {
      throw new TransactionRevertedError(receipt);
    }
    return receipt;
  }

  /**
   * Waits for the receipt of a submitted transaction, retrying the wait (never the send).
   * Does not check its status
   */
  async #waitForTransactionReceipt(hash: Hex): Promise<TransactionReceipt> {
    let attempts = 1;
    let timeout = 120_000;
    // sometimes on anvil, transactions gets stuck for unknown reasons
    if (this.#anvilInfo) {
      attempts = 3;
      timeout = 12_000;
      try {
        await this.anvil.mine({ blocks: 1 });
      } catch {}
    }
    let error: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const receipt = await this.pub.waitForTransactionReceipt({
          hash,
          timeout,
        });
        this.logger.debug({ hash, status: receipt.status }, "received receipt");
        return receipt;
      } catch (e) {
        error = e;
        this.logger.debug(
          { hash },
          `receipt wait ${i + 1}/${attempts} failed: ${LiquidatorError.describe(e)}`,
        );
      }
    }
    throw error instanceof WaitForTransactionReceiptTimeoutError
      ? new ReceiptTimeoutError(hash, error)
      : new ReceiptLookupError(hash, error);
  }

  /**
   * Returns the inflated gas price (wei per gas) used to size transactions.
   * Mirrors the inflation applied in `#send()` so the balance check and
   * the actual transaction cost agree on the gas price.
   */
  async #effectiveGasPrice(): Promise<bigint> {
    const { maxFeePerGas, maxPriorityFeePerGas } =
      await this.pub.estimateFeesPerGas();
    if (maxFeePerGas && maxPriorityFeePerGas) {
      return (
        MAX_FEE_MULTIPLIER * maxFeePerGas +
        PRIORITY_FEE_MULTIPLIER * maxPriorityFeePerGas
      );
    }
    // legacy / non EIP-1559 chains
    return this.pub.getGasPrice();
  }

  async #checkBalance(): Promise<void> {
    const balance = await this.pub.getBalance({ address: this.address });
    const gasPrice = await this.#effectiveGasPrice();
    const { minBalanceGas } = this.config;
    const minBalance = minBalanceGas * gasPrice;
    this.#balance = {
      value: balance,
      status: balance >= minBalance ? "healthy" : "alert",
    };
    this.logger.debug(
      {
        balance: formatEther(balance),
        minBalance: formatEther(minBalance),
        minBalanceGas,
        gasPrice,
      },
      `liquidator balance is ${formatEther(balance)}`,
    );
    if (balance < minBalance) {
      this.notifier.alert(
        new LowBalanceNotification(
          this.config.network,
          this.address,
          balance,
          minBalance,
          minBalanceGas,
          gasPrice,
        ),
      );
    }
  }

  public get pub(): PublicClient {
    if (!this.#publicClient) {
      throw new Error("public client not initialized");
    }
    return this.#publicClient;
  }

  public get wallet(): WalletClient<Transport, Chain, Account, undefined> {
    if (!this.#walletClient) {
      throw new Error("wallet client not initialized");
    }
    return this.#walletClient;
  }

  public get anvil(): AnvilClient {
    if (!this.config.optimistic) {
      throw new Error("test config is only available in optimistic mode");
    }
    if (!this.#testClient) {
      throw new Error("test client not initialized");
    }
    return this.#testClient;
  }

  public get account(): Account {
    return this.wallet.account;
  }

  public get address(): Address {
    return this.wallet.account.address;
  }

  public get balance(): HealthStatusValue<bigint> | undefined {
    return this.#balance;
  }

  public get anvilForkBlock(): bigint {
    const n = this.#anvilInfo?.forkConfig.forkBlockNumber;
    if (!n) {
      throw new Error("cannot get anvil fork block");
    }
    return BigInt(n);
  }
}
