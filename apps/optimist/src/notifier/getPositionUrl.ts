import type { Address } from "viem";

/**
 * Link to a credit account in the Gearbox app:
 * `https://app.gearbox.finance/explore/position/<chainId>/<borrower>/<creditAccount>`
 * @param borrower wallet that holds the position
 */
export function getPositionUrl(
  chainId: number,
  borrower: Address,
  creditAccount: Address,
): string {
  return `https://app.gearbox.finance/explore/position/${chainId}/${borrower}/${creditAccount}`;
}
