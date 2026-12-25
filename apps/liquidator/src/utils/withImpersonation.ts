import type { AnvilClient } from "@gearbox-protocol/sdk/dev";
import type { Address } from "viem";
import type { ILogger } from "../log/index.js";

/**
 * Runs `fn` while anvil impersonates `address`, and stops impersonating it
 * even if `fn` throws. When both fail, the error of `fn` is thrown and the
 * other one is logged
 */
export async function withImpersonation<T>(
  anvil: AnvilClient,
  address: Address,
  logger: ILogger,
  fn: () => Promise<T>,
): Promise<T> {
  await anvil.impersonateAccount({ address });
  let result: T;
  try {
    result = await fn();
  } catch (e) {
    try {
      await anvil.stopImpersonatingAccount({ address });
    } catch (stopError) {
      logger.warn(stopError, `failed to stop impersonating ${address}`);
    }
    throw e;
  }
  await anvil.stopImpersonatingAccount({ address });
  return result;
}
