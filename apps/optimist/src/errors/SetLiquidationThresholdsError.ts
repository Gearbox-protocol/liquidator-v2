import { causeChain, LiquidatorError } from "@gearbox-protocol/cli-utils";
import { WaitForTransactionReceiptTimeoutError } from "viem";

/**
 * `zero` when every collateral LT is set to zero, `fixed` when the configured LTs are set
 */
export type LiquidationThresholdsChange = "zero" | "fixed";

const FAILED: Record<LiquidationThresholdsChange, string> = {
  zero: "Failed to zero collateral LTs",
  fixed: "Failed to set collateral LTs",
};

const TIMED_OUT: Record<LiquidationThresholdsChange, string> = {
  zero: "Timed out waiting for confirmation of zeroing collateral LTs",
  fixed: "Timed out waiting for confirmation of setting collateral LTs",
};

/**
 * Changing collateral liquidation thresholds on the fork failed
 */
export class SetLiquidationThresholdsError extends LiquidatorError {
  override name = "SetLiquidationThresholdsError";

  constructor(change: LiquidationThresholdsChange, cause: unknown) {
    const timedOut = causeChain(cause).some(
      e => e instanceof WaitForTransactionReceiptTimeoutError,
    );
    super(
      timedOut
        ? TIMED_OUT[change]
        : `${FAILED[change]}: ${LiquidatorError.describe(cause)}`,
      { cause },
    );
  }
}
