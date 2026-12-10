import { BigIntMath } from "@gearbox-protocol/sdk/onchain";

/**
 * State of the instant redemption route mToken -> mTBILL -> USTB -> USDC.
 *
 * mToken and mTBILL amounts, prices and limits have 18 decimals,
 * USDC amounts have `usdcDecimals`, USTB amounts have `ustbDecimals`
 */
export interface MidasRouteState {
  usdcDecimals: number;
  ustbDecimals: number;
  mTokenPrice: bigint;
  mTokenVaultUsdc: bigint;
  mTokenVaultMTbill: bigint;
  mTokenLimitLeft: bigint;
  mTbillPrice: bigint;
  mTbillVaultUsdc: bigint;
  mTbillVaultUstb: bigint;
  mTbillLimitLeft: bigint;
  /**
   * USDC paid for one whole USTB, after fee
   */
  usdcPerUstb: bigint;
  ustbRedemptionUsdc: bigint;
}

/**
 * Amounts in USDC units
 */
export interface MidasLiquidity {
  /**
   * What one instant redemption from the mToken vault can pay out
   */
  available: bigint;
  /**
   * `minPositionBps` of the position value
   */
  required: bigint;
  marketBlocked: boolean;
}

/**
 * Decides whether the smallest liquidation of an mToken position, which redeems
 * `minPositionBps` of it, can be paid out by instant redemption.
 *
 * Each vault pays from its own USDC first and redeems only the missing amount one hop downstream,
 * so the capacities of the hops add up
 */
export function midasLiquidity(
  s: MidasRouteState,
  balance: bigint,
  minPositionBps: bigint,
): MidasLiquidity {
  const d = s.usdcDecimals;
  const ustbHop = BigIntMath.min(
    (s.mTbillVaultUstb * s.usdcPerUstb) / 10n ** BigInt(s.ustbDecimals),
    s.ustbRedemptionUsdc,
  );
  const mTbillCap = s.mTbillVaultUsdc + ustbHop;
  const mTbillHop = BigIntMath.min(
    toUsdc(s.mTokenVaultMTbill, s.mTbillPrice, d),
    mTbillCap,
    toUsdc(s.mTbillLimitLeft, s.mTbillPrice, d),
  );
  const available = BigIntMath.min(
    s.mTokenVaultUsdc + mTbillHop,
    toUsdc(s.mTokenLimitLeft, s.mTokenPrice, d),
  );
  const required =
    (balance * s.mTokenPrice * minPositionBps) /
    (10_000n * 10n ** BigInt(36 - d));
  return { available, required, marketBlocked: available < required };
}

/**
 * USD value of an 18-decimal amount at an 18-decimal price, in USDC units, rounded down
 */
export function toUsdc(
  amount: bigint,
  price: bigint,
  usdcDecimals: number,
): bigint {
  return (amount * price) / 10n ** BigInt(36 - usdcDecimals);
}

export function limitLeft(limit: bigint, used: bigint): bigint {
  return limit > used ? limit - used : 0n;
}
