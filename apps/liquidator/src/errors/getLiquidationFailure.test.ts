import {
  failureReason,
  formatFailureReason,
  type RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  AddressMap,
  json_parse,
  json_stringify,
  SimulationError,
} from "@gearbox-protocol/sdk/onchain";
import {
  type Address,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  encodeFunctionData,
  type Hex,
  HttpRequestError,
  parseAbi,
  RawContractError,
  type TransactionReceipt,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { describe, expect, it } from "vitest";

import { ApproveTokenError } from "./ApproveTokenError.js";
import { ExecuteLiquidationError } from "./ExecuteLiquidationError.js";
import { getLiquidationFailure } from "./getLiquidationFailure.js";
import { LiquidationSkippedError } from "./LiquidationSkippedError.js";
import { PrepareLiquidationError } from "./PrepareLiquidationError.js";
import { PreviewLiquidationError } from "./PreviewLiquidationError.js";
import { ReceiptTimeoutError } from "./ReceiptTimeoutError.js";
import { SimulateLiquidationError } from "./SimulateLiquidationError.js";
import { TransactionRevertedError } from "./TransactionRevertedError.js";

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const ROUTER: Address = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const TOKEN: Address = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const TX_HASH: Hex = `0x${"ab".repeat(32)}`;

const abi = parseAbi([
  "function liquidateCreditAccount(address creditAccount, address to)",
  "error SafeTransferFailed()",
  "error InsufficientBalance(address token, uint256 amount)",
]);

function revertError(data: Hex): ContractFunctionRevertedError {
  return new ContractFunctionRevertedError({
    abi,
    data,
    functionName: "liquidateCreditAccount",
  });
}

function executionError(data: Hex): ContractFunctionExecutionError {
  return new ContractFunctionExecutionError(revertError(data), {
    abi,
    args: [FACADE, FACADE],
    contractAddress: FACADE,
    functionName: "liquidateCreditAccount",
  });
}

function minedRevert(): TransactionRevertedError {
  return new TransactionRevertedError({
    transactionHash: TX_HASH,
  } as TransactionReceipt);
}

const safeTransferFailed = encodeErrorResult({
  abi,
  errorName: "SafeTransferFailed",
});

const FACADE_CALL: RevertedCall = {
  contract: FACADE,
  label: "Gearbox::CreditFacadeV3",
  functionName: "liquidateCreditAccount",
  revert: "SafeTransferFailed",
};
const ROUTER_CALL: RevertedCall = {
  contract: ROUTER,
  label: "Gearbox::RouterV3",
  functionName: "route",
  revert: "SafeTransferFailed",
};
const TOKEN_CALL: RevertedCall = {
  contract: TOKEN,
  label: "Token::USDC",
  functionName: "transfer",
  revert: "paused",
};

const SIMULATION_MESSAGE =
  "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed";

describe("getLiquidationFailure", () => {
  describe("skips", () => {
    it("returns a skip thrown at the top of the chain", () => {
      const e = new LiquidationSkippedError(
        "zero-optimal-amount",
        "optimal liquidation amount is zero",
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "skipped",
        reason: "zero-optimal-amount",
        message: "optimal liquidation amount is zero",
      });
    });

    it("keeps the phase of a skip wrapped in the error of its phase", () => {
      const skip = new LiquidationSkippedError(
        "not-partially-liquidatable",
        "account cannot be partially liquidated",
      );
      const e = new PreviewLiquidationError("Partial wallet liquidation", skip);
      expect(getLiquidationFailure(e)).toEqual({
        code: "skipped",
        reason: "not-partially-liquidatable",
        message:
          "Partial wallet liquidation preview: account cannot be partially liquidated",
      });
    });

    it("prefers a skip over the revert it wraps", () => {
      const e = new SimulateLiquidationError(
        new LiquidationSkippedError(
          "not-liquidatable",
          "credit account is not liquidatable",
          { cause: executionError(safeTransferFailed) },
        ),
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "skipped",
        reason: "not-liquidatable",
        message: "Simulating liquidation: credit account is not liquidatable",
      });
    });
  });

  describe("call reverts", () => {
    it("keeps the top-level revert that viem decoded", () => {
      const e = new SimulateLiquidationError(
        executionError(safeTransferFailed),
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "reverted",
        message: SIMULATION_MESSAGE,
        reverts: [
          {
            contract: FACADE,
            functionName: "liquidateCreditAccount",
            revert: "SafeTransferFailed",
          },
        ],
      });
    });

    it("labels the contract of a revert decoded by viem", () => {
      const labels = new AddressMap([[FACADE, "Gearbox::CreditFacadeV3"]]);
      expect(
        getLiquidationFailure(
          new SimulateLiquidationError(executionError(safeTransferFailed)),
          { labels },
        ),
      ).toMatchObject({
        reverts: [{ contract: FACADE, label: "Gearbox::CreditFacadeV3" }],
      });
    });

    it("falls back to the top-level revert when the trace has no frames", () => {
      expect(
        getLiquidationFailure(executionError(safeTransferFailed), {
          tracedReverts: [],
        }),
      ).toMatchObject({
        reverts: [{ contract: FACADE, revert: "SafeTransferFailed" }],
      });
    });

    it("keeps a trace with one frame", () => {
      expect(
        getLiquidationFailure(executionError(safeTransferFailed), {
          tracedReverts: [FACADE_CALL],
        }),
      ).toMatchObject({ reverts: [FACADE_CALL] });
    });

    it("keeps every frame of the trace", () => {
      expect(
        getLiquidationFailure(
          new SimulateLiquidationError(executionError(safeTransferFailed)),
          { tracedReverts: [FACADE_CALL, ROUTER_CALL, TOKEN_CALL] },
        ),
      ).toEqual({
        code: "reverted",
        message: SIMULATION_MESSAGE,
        reverts: [FACADE_CALL, ROUTER_CALL, TOKEN_CALL],
      });
    });

    it("keeps revert arguments as decoded, bigints included", () => {
      const data = encodeErrorResult({
        abi,
        errorName: "InsufficientBalance",
        args: [FACADE, 10n ** 30n],
      });
      expect(getLiquidationFailure(executionError(data))).toMatchObject({
        code: "reverted",
        reverts: [
          { revert: "InsufficientBalance", revertArgs: [FACADE, 10n ** 30n] },
        ],
      });
    });

    it("uses the require message as the revert", () => {
      const data = encodeErrorResult({
        abi: parseAbi(["error Error(string)"]),
        errorName: "Error",
        args: ["not enough collateral"],
      });
      expect(getLiquidationFailure(executionError(data))).toMatchObject({
        code: "reverted",
        reverts: [{ revert: "not enough collateral" }],
      });
    });

    it("uses the selector of an error that is not in the ABI", () => {
      const data: Hex =
        "0x12345678000000000000000000000000000000000000000000000000000000000000002a";
      expect(getLiquidationFailure(executionError(data))).toMatchObject({
        code: "reverted",
        reverts: [{ revert: "0x12345678" }],
      });
    });

    it("reads the function of an SDK simulation", () => {
      const callData = encodeFunctionData({
        abi,
        functionName: "liquidateCreditAccount",
        args: [FACADE, FACADE],
      });
      const e = new SimulationError(
        new RawContractError({ data: safeTransferFailed }),
        { to: FACADE, data: callData },
        [...abi],
      );
      expect(getLiquidationFailure(e)).toMatchObject({
        code: "reverted",
        reverts: [
          {
            contract: FACADE,
            functionName: "liquidateCreditAccount",
            revert: "SafeTransferFailed",
          },
        ],
      });
    });
  });

  describe("mined reverts", () => {
    it("names the liquidation without a trace", () => {
      expect(
        getLiquidationFailure(new ExecuteLiquidationError(minedRevert())),
      ).toEqual({
        code: "tx-reverted",
        message: "Executing liquidation: transaction reverted",
      });
    });

    it("names the approval that reverted, not the liquidation", () => {
      const e = new PrepareLiquidationError(
        new ApproveTokenError("USDC", minedRevert()),
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "tx-reverted",
        message:
          "Preparing for liquidation: Failed to approve USDC: transaction reverted",
      });
    });

    it("keeps the traced calls", () => {
      expect(
        getLiquidationFailure(new ExecuteLiquidationError(minedRevert()), {
          tracedReverts: [FACADE_CALL, ROUTER_CALL, TOKEN_CALL],
        }),
      ).toEqual({
        code: "tx-reverted",
        message: "Executing liquidation: transaction reverted",
        reverts: [FACADE_CALL, ROUTER_CALL, TOKEN_CALL],
      });
    });
  });

  describe("receipt timeouts", () => {
    it("classifies the liquidator's timeout", () => {
      const e = new ExecuteLiquidationError(
        new ReceiptTimeoutError(
          TX_HASH,
          new WaitForTransactionReceiptTimeoutError({ hash: TX_HASH }),
        ),
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "receipt-timeout",
        message:
          "Executing liquidation: transaction submitted, but timed out waiting for its receipt",
      });
    });

    it("classifies viem's timeout of a direct write", () => {
      const e = new WaitForTransactionReceiptTimeoutError({ hash: TX_HASH });
      expect(getLiquidationFailure(e)).toEqual({
        code: "receipt-timeout",
        message: "timed out waiting for the transaction receipt",
      });
    });
  });

  describe("other errors", () => {
    it("uses the complete message of a phase error", () => {
      const e = new PreviewLiquidationError(
        "Full liquidation",
        new Error("no route found"),
      );
      expect(getLiquidationFailure(e)).toEqual({
        code: "other",
        message: "Full liquidation preview: no route found",
      });
    });

    it("uses the first line of a plain error", () => {
      const e = new Error(`no route found\n${"x".repeat(300)}`);
      expect(getLiquidationFailure(e)).toEqual({
        code: "other",
        message: "no route found",
      });
    });

    it("describes a value that is not an error", () => {
      expect(getLiquidationFailure("socket hang up")).toEqual({
        code: "other",
        message: "socket hang up",
      });
    });
  });

  it("keeps hashes, URLs and request bodies out of the message, and addresses and arguments out of Telegram", () => {
    const http = new HttpRequestError({
      url: "https://rpc.example.com/secret-key",
      body: { method: "eth_call", params: [{ data: safeTransferFailed }] },
      status: 429,
    });
    const failures = [
      getLiquidationFailure(new ExecuteLiquidationError(minedRevert()), {
        tracedReverts: [FACADE_CALL, ROUTER_CALL, TOKEN_CALL],
      }),
      getLiquidationFailure(
        new PreviewLiquidationError("Full liquidation", http),
      ),
      getLiquidationFailure(
        executionError(
          encodeErrorResult({
            abi,
            errorName: "InsufficientBalance",
            args: [TOKEN, 10n ** 30n],
          }),
        ),
      ),
    ];
    for (const failure of failures) {
      expect(json_stringify(failure)).not.toContain(TX_HASH);
      expect(failure.message).not.toContain("https://");
      expect(failure.message).not.toContain("eth_call");
      const line = formatFailureReason(failureReason(failure));
      expect(line).not.toMatch(/0x[0-9a-fA-F]{40}/);
      expect(line).not.toContain(`${10n ** 30n}`);
      expect(json_parse(json_stringify(failure))).toEqual(failure);
    }
  });
});
