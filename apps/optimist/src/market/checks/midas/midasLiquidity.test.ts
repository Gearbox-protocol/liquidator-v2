import { describe, expect, it } from "vitest";

import {
  limitLeft,
  type MidasRouteState,
  midasLiquidity,
  toUsdc,
} from "./midasLiquidity";

const WAD = 10n ** 18n;
const USDC = 10n ** 6n;
const USTB = 10n ** 6n;
const MIN_POSITION_BPS = 1000n;

const POSITIONS = [
  228_000n * WAD,
  287_507_450_000_000_000_000_000n,
  771_000n * WAD,
];

/**
 * Route as seen by the failed optimist run: USTB redemption holds 2.908898 USDC
 */
const RUN: MidasRouteState = {
  usdcDecimals: 6,
  ustbDecimals: 6,
  mTokenPrice: 1_142_614_000_000_000_000n,
  mTokenVaultUsdc: 0n,
  mTokenVaultMTbill: 5_667_067n * WAD,
  mTokenLimitLeft: 200_000n * WAD,
  mTbillPrice: 1_081_700_000_000_000_000n,
  mTbillVaultUsdc: 4n,
  mTbillVaultUstb: 2_124_738_250_000n,
  mTbillLimitLeft: 10_000_000n * WAD,
  usdcPerUstb: 11_310_000n,
  ustbRedemptionUsdc: 2_908_898n,
};

const FUNDED: MidasRouteState = {
  ...RUN,
  ustbRedemptionUsdc: 5_000_000n * USDC,
};

function available(s: MidasRouteState): bigint {
  return midasLiquidity(s, 0n, MIN_POSITION_BPS).available;
}

describe("midasLiquidity", () => {
  it("blocks all positions of the failed run", () => {
    for (const balance of POSITIONS) {
      const r = midasLiquidity(RUN, balance, MIN_POSITION_BPS);
      expect(r.available).toBe(2_908_902n);
      expect(r.marketBlocked).toBe(true);
    }
  });

  it("requires 10% of the position value", () => {
    const r = midasLiquidity(RUN, POSITIONS[1], MIN_POSITION_BPS);
    expect(r.required).toBe(32_851_003_747n);
  });

  it("does not block when the USTB redemption is funded", () => {
    for (const balance of POSITIONS) {
      expect(midasLiquidity(FUNDED, balance, MIN_POSITION_BPS)).toMatchObject({
        marketBlocked: false,
      });
    }
  });

  it("counts USDC the mToken vault holds when downstream is empty", () => {
    const s: MidasRouteState = {
      ...RUN,
      mTokenVaultUsdc: 50_000n * USDC,
      mTbillVaultUsdc: 0n,
      ustbRedemptionUsdc: 0n,
    };
    expect(available(s)).toBe(50_000n * USDC);
  });

  it("adds USDC held by each hop", () => {
    const s: MidasRouteState = {
      ...RUN,
      mTokenVaultUsdc: 7n * USDC,
      mTbillVaultUsdc: 5n * USDC,
      ustbRedemptionUsdc: 3n * USDC,
    };
    expect(available(s)).toBe(15n * USDC);
  });

  it("is limited by mTBILL in the mToken vault", () => {
    const s: MidasRouteState = { ...FUNDED, mTokenVaultMTbill: 1_000n * WAD };
    expect(available(s)).toBe(1_081_700_000n);
  });

  it("is limited by USTB in the mTBILL vault", () => {
    const s: MidasRouteState = { ...FUNDED, mTbillVaultUstb: 100n * USTB };
    expect(available(s)).toBe(1_131_000_004n);
  });

  it("blocks when the mToken daily limit left is below required", () => {
    const s: MidasRouteState = { ...FUNDED, mTokenLimitLeft: 10_000n * WAD };
    const r = midasLiquidity(s, POSITIONS[1], MIN_POSITION_BPS);
    expect(r.available).toBe(11_426_140_000n);
    expect(r.marketBlocked).toBe(true);
  });

  it("is limited by the mTBILL daily limit left", () => {
    const s: MidasRouteState = { ...FUNDED, mTbillLimitLeft: 1_000n * WAD };
    expect(available(s)).toBe(1_081_700_000n);
  });

  it("has nothing available when a daily limit is used up", () => {
    const s: MidasRouteState = {
      ...FUNDED,
      mTokenVaultUsdc: 1_000n * USDC,
      mTokenLimitLeft: limitLeft(200_000n * WAD, 200_000n * WAD),
    };
    expect(available(s)).toBe(0n);
  });

  it("does not block when available equals required", () => {
    const s: MidasRouteState = {
      ...RUN,
      mTokenPrice: WAD,
      mTokenVaultUsdc: 100n * USDC,
      mTbillVaultUsdc: 0n,
      ustbRedemptionUsdc: 0n,
    };
    expect(midasLiquidity(s, 1_000n * WAD, MIN_POSITION_BPS)).toEqual({
      available: 100n * USDC,
      required: 100n * USDC,
      marketBlocked: false,
    });
    expect(
      midasLiquidity(s, 1_000n * WAD + 10n ** 13n, MIN_POSITION_BPS)
        .marketBlocked,
    ).toBe(true);
  });
});

describe("toUsdc", () => {
  it("rounds 18-decimal values down to USDC units", () => {
    expect(toUsdc(999_999_999_999n, WAD, 6)).toBe(0n);
    expect(toUsdc(1_999_999_999_999n, WAD, 6)).toBe(1n);
    expect(toUsdc(3n * WAD, WAD / 3n, 6)).toBe(999_999n);
  });
});

describe("limitLeft", () => {
  it("is never negative", () => {
    expect(limitLeft(100n, 30n)).toBe(70n);
    expect(limitLeft(100n, 100n)).toBe(0n);
    expect(limitLeft(100n, 150n)).toBe(0n);
  });
});
