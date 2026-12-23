import {
  MAX_REASON_LENGTH,
  type RevertedCall,
} from "@gearbox-protocol/liquidator-v2-config";
import {
  type CreditAccountData,
  chains,
  type OnchainSDK,
} from "@gearbox-protocol/sdk/onchain";
import { md } from "@vlad-yakovlev/telegram-md";
import type { Hex } from "viem";
import { describe, expect, it } from "vitest";

import type { ExplainedLiquidation } from "../../errors/index.js";
import { LiquidationErrorNotification } from "./LiquidationErrorNotification.js";

const SDK = { client: { chain: chains.Mainnet } } as unknown as OnchainSDK;

const CA = {
  creditAccount: "0x1111111111111111111111111111111111111111",
  creditManager: "0x2222222222222222222222222222222222222222",
  healthFactor: 9_500n * 10n ** 14n,
} as unknown as CreditAccountData;

const TX_HASH: Hex = `0x${"ab".repeat(32)}`;

const FACADE_CALL: RevertedCall = {
  contract: "0x3333333333333333333333333333333333333333",
  label: "Gearbox::CreditFacadeV3",
  functionName: "liquidateCreditAccount",
  revert: "SafeTransferFailed",
};
const PREVIEW_CALL: RevertedCall = {
  label: "Gearbox::PartialLiquidator",
  functionName: "preview",
  revert: "RouteFailed",
};
const TOKEN_CALL: RevertedCall = {
  contract: "0x4444444444444444444444444444444444444444",
  label: "Token::USDC",
  functionName: "transfer",
  revert: "paused",
  revertArgs: [7n],
};

const REVERTED: ExplainedLiquidation = {
  failure: {
    code: "tx-reverted",
    message: "Executing liquidation: transaction reverted",
  },
  txHash: TX_HASH,
};

function errorLine(text: string): string {
  return text.split("\n").find(l => l.startsWith("Error: ")) ?? "";
}

/**
 * MarkdownV2 source with the escapes removed, so that expectations read as the message does
 */
function plainMd(n: LiquidationErrorNotification): string {
  return md.build(n.md).replace(/\\(.)/g, "$1");
}

describe("LiquidationErrorNotification", () => {
  it("shows the failure and links the transaction", () => {
    const n = new LiquidationErrorNotification(SDK, CA, "Full", REVERTED, [
      "liquidateCreditAccount",
    ]);
    expect(errorLine(n.plain)).toBe(
      "Error: Executing liquidation: transaction reverted",
    );
    expect(n.plain).toContain(`Tx: https://etherscan.io/tx/${TX_HASH}`);
    expect(errorLine(plainMd(n))).toBe(
      "Error: `Executing liquidation: transaction reverted`",
    );
    expect(plainMd(n)).toContain(
      `Tx: [${TX_HASH}](https://etherscan.io/tx/${TX_HASH})`,
    );
  });

  it("shows the call where a revert originated", () => {
    const n = new LiquidationErrorNotification(SDK, CA, "Full", {
      failure: {
        code: "reverted",
        message:
          "Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed",
        reverts: [FACADE_CALL, TOKEN_CALL],
      },
    });
    expect(errorLine(n.plain)).toBe(
      "Error: Simulating liquidation: liquidateCreditAccount reverted: SafeTransferFailed (origin: USDC.transfer: paused)",
    );
    expect(n.plain).not.toContain("Tx:");
  });

  it("cuts a long failure at the shared limit, keeping the operation and origin", () => {
    const n = new LiquidationErrorNotification(SDK, CA, "Full", {
      failure: {
        code: "reverted",
        message: `Partial liquidation preview: ${"x".repeat(300)}`,
        reverts: [PREVIEW_CALL, TOKEN_CALL],
      },
    });
    const reason = errorLine(n.plain).slice("Error: ".length);
    expect(reason).toHaveLength(MAX_REASON_LENGTH);
    expect(reason.startsWith("Partial liquidation preview: x")).toBe(true);
    expect(reason.endsWith("… (origin: USDC.transfer: paused)")).toBe(true);
  });

  it("links a transaction whose receipt timed out", () => {
    const n = new LiquidationErrorNotification(SDK, CA, "Full", {
      failure: {
        code: "receipt-timeout",
        message:
          "Executing liquidation: transaction submitted, but timed out waiting for its receipt",
      },
      txHash: TX_HASH,
    });
    expect(n.plain).toContain(`Tx: https://etherscan.io/tx/${TX_HASH}`);
  });
});
