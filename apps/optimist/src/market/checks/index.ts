import type { NetworkType } from "@gearbox-protocol/sdk/onchain";

import type { IMarketCheck } from "../types";

export const MARKET_CHECKS: Partial<Record<NetworkType, IMarketCheck[]>> = {};
