import type { MarketCheckResult } from "@gearbox-protocol/liquidator-v2-config";
import {
  type CreditAccountData,
  formatBN,
  MidasRedemptionVaultAdapterContract,
} from "@gearbox-protocol/sdk/onchain";
import { type Address, erc20Abi, formatUnits, isAddressEqual } from "viem";

import DI from "../../../di";
import type { TypedSDK } from "../../../types";
import type { IMarketCheck } from "../../types";
import {
  midasDataFeedAbi,
  midasRedemptionVaultAbi,
  ustbRedemptionAbi,
} from "./midasAbi";
import {
  limitLeft,
  type MidasRouteState,
  midasLiquidity,
  toUsdc,
} from "./midasLiquidity";

const SECONDS_PER_DAY = 86_400n;
const MTOKEN_DECIMALS = 18;

export interface MidasLiquidityCheckOptions {
  id: string;
  /**
   * Credit manager whose Midas redemption vault adapter starts the route
   */
  creditManager: Address;
  /**
   * Share of a position, in bps, that the smallest liquidation (partial or deleverage) redeems
   */
  minPositionBps: bigint;
}

/**
 * Addresses of the route mToken -> mTBILL -> USTB -> USDC, read from the contracts on each run
 */
interface MidasRoute {
  mToken: Address;
  mTokenVault: Address;
  mTokenFeed: Address;
  mTbill: Address;
  mTbillVault: Address;
  mTbillFeed: Address;
  ustbRedemption: Address;
  ustb: Address;
  usdc: Address;
}

/**
 * Marks accounts of a credit manager as market-blocked when the instant redemption route
 * mToken -> mTBILL -> USTB -> USDC cannot pay out `minPositionBps` of their mToken position.
 *
 * Models balances on every hop and Midas daily limits. Does not model per-token allowance,
 * pause, sanctions or swaps after redemption
 */
export class MidasLiquidityCheck implements IMarketCheck {
  public readonly id: string;
  readonly #creditManager: Address;
  readonly #minPositionBps: bigint;

  constructor(opts: MidasLiquidityCheckOptions) {
    this.id = opts.id;
    this.#creditManager = opts.creditManager;
    this.#minPositionBps = opts.minPositionBps;
  }

  public matches(account: CreditAccountData, sdk: TypedSDK): boolean {
    if (!isAddressEqual(account.creditManager, this.#creditManager)) {
      return false;
    }
    const { mToken } = this.#adapter(sdk);
    return mTokenBalance(account, mToken) > 1n;
  }

  public async run(
    accounts: CreditAccountData[],
    sdk: TypedSDK,
  ): Promise<MarketCheckResult[]> {
    // checks are constructed at import, before the logger can be
    const logger = DI.create(DI.Logger, "MidasLiquidityCheck");
    const route = await this.#discoverRoute(sdk);
    const state = await this.#readState(sdk, route);
    const { usdcDecimals } = state;

    const symbol = sdk.tokensMeta.symbol(route.mToken);
    const title = `${symbol} instant redemption liquidity`;
    const share = `${Number(this.#minPositionBps) / 100}% of position`;
    const usdc = (amount: bigint): string =>
      `${formatUnits(amount, usdcDecimals)} USDC`;
    const routeDetails: Record<string, string> = {
      mTokenVaultUsdc: usdc(state.mTokenVaultUsdc),
      mTokenVaultMTbill: `${formatUnits(state.mTokenVaultMTbill, MTOKEN_DECIMALS)} mTBILL`,
      mTbillVaultUsdc: usdc(state.mTbillVaultUsdc),
      mTbillVaultUstb: `${formatUnits(state.mTbillVaultUstb, state.ustbDecimals)} USTB`,
      ustbRedemptionUsdc: usdc(state.ustbRedemptionUsdc),
      mTokenLimitLeft: `${formatUnits(state.mTokenLimitLeft, MTOKEN_DECIMALS)} ${symbol}`,
      mTbillLimitLeft: `${formatUnits(state.mTbillLimitLeft, MTOKEN_DECIMALS)} mTBILL`,
      mTokenVault: route.mTokenVault,
      mTbillVault: route.mTbillVault,
      ustbRedemption: route.ustbRedemption,
    };

    return accounts.map(account => {
      const balance = mTokenBalance(account, route.mToken);
      const { available, required, marketBlocked } = midasLiquidity(
        state,
        balance,
        this.#minPositionBps,
      );
      const cmp = marketBlocked ? "<" : ">=";
      const position = toUsdc(balance, state.mTokenPrice, usdcDecimals);
      const result: MarketCheckResult = {
        check: this.id,
        title,
        account: account.creditAccount,
        marketBlocked,
        summary: `available ${formatBN(available, usdcDecimals)} USDC ${cmp} required ${formatBN(required, usdcDecimals)} USDC (${share})`,
      };
      // top-level checksummed `account` is the field liquidator logs are filtered by
      logger.info(
        {
          account: result.account,
          check: this.id,
          marketBlocked,
          available: usdc(available),
          required: `${usdc(required)} (${share})`,
          position: `${formatUnits(balance, MTOKEN_DECIMALS)} ${symbol} (${usdc(position)})`,
          ...routeDetails,
        },
        `${title}: ${result.summary}`,
      );
      return result;
    });
  }

  #adapter(sdk: TypedSDK): MidasRedemptionVaultAdapterContract {
    const { creditManager } = sdk.marketRegister.findCreditManager(
      this.#creditManager,
    );
    const adapters = creditManager.adapters
      .values()
      .filter(a => a instanceof MidasRedemptionVaultAdapterContract);
    if (adapters.length !== 1) {
      throw new Error(
        `expected one midas redemption vault adapter in ${creditManager.name}, found ${adapters.length}`,
      );
    }
    const [adapter] = adapters;
    if (adapter.gateway) {
      throw new Error(
        `midas redemption vault adapter ${adapter.address} uses gateway ${adapter.gateway}`,
      );
    }
    return adapter;
  }

  async #discoverRoute(sdk: TypedSDK): Promise<MidasRoute> {
    const { client, currentBlock: blockNumber } = sdk;
    const { targetContract: mTokenVault, mToken } = this.#adapter(sdk);

    const [mTbillVault, mTokenFeed] = await client.multicall({
      contracts: [
        {
          address: mTokenVault,
          abi: midasRedemptionVaultAbi,
          functionName: "redemptionVault",
        },
        {
          address: mTokenVault,
          abi: midasRedemptionVaultAbi,
          functionName: "mTokenDataFeed",
        },
      ],
      allowFailure: false,
      blockNumber,
    });
    const [mTbill, ustbRedemption, mTbillFeed] = await client.multicall({
      contracts: [
        {
          address: mTbillVault,
          abi: midasRedemptionVaultAbi,
          functionName: "mToken",
        },
        {
          address: mTbillVault,
          abi: midasRedemptionVaultAbi,
          functionName: "ustbRedemption",
        },
        {
          address: mTbillVault,
          abi: midasRedemptionVaultAbi,
          functionName: "mTokenDataFeed",
        },
      ],
      allowFailure: false,
      blockNumber,
    });
    const [ustb, usdc] = await client.multicall({
      contracts: [
        {
          address: ustbRedemption,
          abi: ustbRedemptionAbi,
          functionName: "SUPERSTATE_TOKEN",
        },
        {
          address: ustbRedemption,
          abi: ustbRedemptionAbi,
          functionName: "USDC",
        },
      ],
      allowFailure: false,
      blockNumber,
    });
    return {
      mToken,
      mTokenVault,
      mTokenFeed,
      mTbill,
      mTbillVault,
      mTbillFeed,
      ustbRedemption,
      ustb,
      usdc,
    };
  }

  async #readState(sdk: TypedSDK, r: MidasRoute): Promise<MidasRouteState> {
    const { client, currentBlock: blockNumber } = sdk;
    const day = sdk.timestamp / SECONDS_PER_DAY;
    const [
      mTokenVaultUsdc,
      mTbillVaultUsdc,
      ustbRedemptionUsdc,
      mTokenVaultMTbill,
      mTbillVaultUstb,
      mTokenPrice,
      mTbillPrice,
      usdcDecimals,
      ustbDecimals,
      mTokenLimit,
      mTokenLimitUsed,
      mTbillLimit,
      mTbillLimitUsed,
    ] = await client.multicall({
      contracts: [
        {
          address: r.usdc,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [r.mTokenVault],
        },
        {
          address: r.usdc,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [r.mTbillVault],
        },
        {
          address: r.usdc,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [r.ustbRedemption],
        },
        {
          address: r.mTbill,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [r.mTokenVault],
        },
        {
          address: r.ustb,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [r.mTbillVault],
        },
        {
          address: r.mTokenFeed,
          abi: midasDataFeedAbi,
          functionName: "getDataInBase18",
        },
        {
          address: r.mTbillFeed,
          abi: midasDataFeedAbi,
          functionName: "getDataInBase18",
        },
        { address: r.usdc, abi: erc20Abi, functionName: "decimals" },
        { address: r.ustb, abi: erc20Abi, functionName: "decimals" },
        {
          address: r.mTokenVault,
          abi: midasRedemptionVaultAbi,
          functionName: "instantDailyLimit",
        },
        {
          address: r.mTokenVault,
          abi: midasRedemptionVaultAbi,
          functionName: "dailyLimits",
          args: [day],
        },
        {
          address: r.mTbillVault,
          abi: midasRedemptionVaultAbi,
          functionName: "instantDailyLimit",
        },
        {
          address: r.mTbillVault,
          abi: midasRedemptionVaultAbi,
          functionName: "dailyLimits",
          args: [day],
        },
      ],
      allowFailure: false,
      blockNumber,
    });
    const [usdcPerUstb] = await client.readContract({
      address: r.ustbRedemption,
      abi: ustbRedemptionAbi,
      functionName: "calculateUsdcOut",
      args: [10n ** BigInt(ustbDecimals)],
      blockNumber,
    });
    return {
      usdcDecimals,
      ustbDecimals,
      mTokenPrice,
      mTokenVaultUsdc,
      mTokenVaultMTbill,
      mTokenLimitLeft: limitLeft(mTokenLimit, mTokenLimitUsed),
      mTbillPrice,
      mTbillVaultUsdc,
      mTbillVaultUstb,
      mTbillLimitLeft: limitLeft(mTbillLimit, mTbillLimitUsed),
      usdcPerUstb,
      ustbRedemptionUsdc,
    };
  }
}

function mTokenBalance(account: CreditAccountData, mToken: Address): bigint {
  return (
    account.tokens.find(t => isAddressEqual(t.token, mToken))?.balance ?? 0n
  );
}
