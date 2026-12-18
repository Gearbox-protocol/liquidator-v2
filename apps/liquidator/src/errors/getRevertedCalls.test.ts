import { readFileSync } from "node:fs";
import { AddressMap } from "@gearbox-protocol/sdk/onchain";
import {
  type Address,
  encodeErrorResult,
  type Hex,
  parseAbi,
  toFunctionSelector,
} from "viem";
import { describe, expect, it } from "vitest";

import { getRevertedCalls } from "./getRevertedCalls.js";

const abi = parseAbi([
  "error Paused(uint256 code)",
  "error RouteFailed(uint256 amount)",
  "error SafeTransferFailed()",
]);

const FACADE: Address = "0xD032Ae98974063Aa4F24d65358f947EE198E4944";
const ROUTER: Address = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
const TOKEN: Address = "0x5FbDB2315678afecb367f032d93F642f64180aa3";

const PAUSED = encodeErrorResult({ abi, errorName: "Paused", args: [7n] });
const SAFE_TRANSFER_FAILED = encodeErrorResult({
  abi,
  errorName: "SafeTransferFailed",
});
const TRANSFER = toFunctionSelector("transfer(address,uint256)");
const LIQUIDATE = toFunctionSelector("liquidateCreditAccount(address,address)");

interface NodeInit {
  address: Address;
  signature?: string;
  data?: Hex;
  success?: boolean;
  output?: Hex;
  kind?: string;
  status?: string;
  label?: string;
  children?: number[];
  /** Defaults to the children, called in order */
  ordering?: Record<string, number>[];
}

function node(init: NodeInit): unknown {
  const children = init.children ?? [];
  const success = init.success ?? false;
  return {
    parent: null,
    children,
    ordering: init.ordering ?? children.map((_, i) => ({ Call: i })),
    trace: {
      success,
      status: init.status ?? (success ? "Return" : "Revert"),
      kind: init.kind ?? "CALL",
      address: init.address.toLowerCase(),
      data: init.data ?? "0x",
      output: init.output ?? "0x",
      decoded: {
        label: init.label ?? null,
        return_data: null,
        call_data: init.signature
          ? { signature: init.signature, args: [] }
          : null,
      },
    },
  };
}

describe("getRevertedCalls", () => {
  it("follows a cast trace through a proxy, skipping a caught failure", () => {
    // Proxy delegates to Impl, which calls RouterV3.route. The router calls transfer twice:
    // the first failure is caught, the second one is wrapped in RouteFailed
    const trace = JSON.parse(
      readFileSync(
        new URL("./__fixtures__/proxyRouterTrace.json", import.meta.url),
        "utf-8",
      ),
    );
    expect(getRevertedCalls(trace, { abi })).toEqual([
      {
        contract: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
        label: "Gearbox::Proxy",
        functionName: "liquidate",
        revert: "RouteFailed",
        revertArgs: [5n],
      },
      {
        contract: ROUTER,
        label: "Gearbox::RouterV3",
        functionName: "route",
        revert: "RouteFailed",
        revertArgs: [5n],
      },
      {
        contract: TOKEN,
        functionName: "transfer",
        revert: "Paused",
        revertArgs: [7n],
      },
    ]);
  });

  it("follows a bubbled revert when a log comes after the failed call", () => {
    const arena = [
      node({
        address: FACADE,
        signature: "liquidateCreditAccount(address,address)",
        output: PAUSED,
        children: [1],
        ordering: [{ Call: 0 }, { Log: 0 }],
      }),
      node({
        address: TOKEN,
        signature: "transfer(address,uint256)",
        output: PAUSED,
      }),
    ];
    expect(
      getRevertedCalls({ arena }, { abi }).map(c => c.functionName),
    ).toEqual(["liquidateCreditAccount", "transfer"]);
  });

  it("stops where the last call succeeded and the revert data differs", () => {
    const arena = [
      node({
        address: FACADE,
        output: SAFE_TRANSFER_FAILED,
        children: [1, 2],
      }),
      node({ address: TOKEN, output: PAUSED }),
      node({ address: TOKEN, success: true }),
    ];
    expect(getRevertedCalls({ arena }, { abi })).toHaveLength(1);
  });

  it("keeps a delegatecall with its own calldata", () => {
    const arena = [
      node({ address: FACADE, data: LIQUIDATE, output: PAUSED, children: [1] }),
      node({
        address: TOKEN,
        kind: "DELEGATECALL",
        data: TRANSFER,
        output: PAUSED,
      }),
    ];
    expect(
      getRevertedCalls({ arena }, { abi }).map(c => c.functionName),
    ).toEqual([LIQUIDATE, TRANSFER]);
  });

  it("returns nothing when the traced call succeeded", () => {
    const arena = [node({ address: FACADE, success: true })];
    expect(getRevertedCalls({ arena }, { abi })).toEqual([]);
  });

  it("uses the selector of an unknown error and of an unknown function", () => {
    const arena = [
      node({
        address: FACADE,
        data: `${LIQUIDATE}00`,
        output:
          "0x12345678000000000000000000000000000000000000000000000000000000000000002a",
      }),
    ];
    expect(getRevertedCalls({ arena }, { abi })).toEqual([
      { contract: FACADE, functionName: LIQUIDATE, revert: "0x12345678" },
    ]);
  });

  it("uses the status when there is no revert data", () => {
    const arena = [node({ address: FACADE, status: "OutOfGas" })];
    expect(getRevertedCalls({ arena }, { abi })).toMatchObject([
      { revert: "OutOfGas" },
    ]);
  });

  it("labels a contract that cast did not label", () => {
    const labels = new AddressMap([
      [FACADE, "Gearbox::CreditFacadeV3"],
      [TOKEN, "Token::USDC"],
    ]);
    const arena = [
      node({
        address: FACADE,
        label: "Gearbox::Facade",
        output: PAUSED,
        children: [1],
      }),
      node({ address: TOKEN, output: PAUSED }),
    ];
    expect(
      getRevertedCalls({ arena }, { abi, labels }).map(c => c.label),
    ).toEqual(["Gearbox::Facade", "Token::USDC"]);
  });

  it("throws on json that is not a cast trace", () => {
    expect(() => getRevertedCalls({ traces: [] }, { abi })).toThrow();
    expect(() =>
      getRevertedCalls({ arena: [{ trace: {} }] }, { abi }),
    ).toThrow();
  });
});
