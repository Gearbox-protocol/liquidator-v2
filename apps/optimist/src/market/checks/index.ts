import type { NetworkType } from "@gearbox-protocol/sdk/onchain";

import type { IMarketCheck } from "../types";
import { MidasLiquidityCheck } from "./midas";

export const MARKET_CHECKS: Partial<Record<NetworkType, IMarketCheck[]>> = {
  Mainnet: [
    new MidasLiquidityCheck({
      id: "midas-mf-one-liquidity",
      // mF-ONE / frxUSD
      creditManager: "0xBAdfE155662646A1A668c00276220B02FB7f1b23",
      minPositionBps: 1000n,
    }),
  ],
};
