import { parseAbi } from "viem";

/**
 * Midas `RedemptionVault` and its `RedemptionVaultWithMToken` / `RedemptionVaultWithUSTB` flavours
 */
export const midasRedemptionVaultAbi = parseAbi([
  "function mToken() view returns (address)",
  "function mTokenDataFeed() view returns (address)",
  "function redemptionVault() view returns (address)",
  "function ustbRedemption() view returns (address)",
  "function instantDailyLimit() view returns (uint256)",
  "function dailyLimits(uint256 day) view returns (uint256)",
]);

export const midasDataFeedAbi = parseAbi([
  "function getDataInBase18() view returns (uint256)",
]);

/**
 * Superstate USTB redemption contract
 */
export const ustbRedemptionAbi = parseAbi([
  "function SUPERSTATE_TOKEN() view returns (address)",
  "function USDC() view returns (address)",
  "function calculateUsdcOut(uint256 superstateTokenInAmount) view returns (uint256 usdcOutAmountAfterFee, uint256 usdPerUstbChainlinkRaw)",
]);
