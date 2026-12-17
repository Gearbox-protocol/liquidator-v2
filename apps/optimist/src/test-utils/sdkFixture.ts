import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import type { TypedSDKState } from "@gearbox-protocol/liquidator-v2-config";
import { json_parse, OnchainSDK } from "@gearbox-protocol/sdk/onchain";
import { AccountsPlugin } from "@gearbox-protocol/sdk/plugins/accounts";
import { custom } from "viem";

import type { TypedSDK } from "../types";

/**
 * `https://state-cache.gearbox.foundation/v2/Mainnet.json`, saved as served.
 * Refresh it when `hydrate` throws `SdkStateVersionMismatchError`
 */
const FIXTURE_URL = new URL(
  "./fixtures/Mainnet.state.json.gz",
  import.meta.url,
);

const offlineTransport = custom({
  request: () => Promise.reject(new Error("fixture SDK has no RPC")),
});

/**
 * Fresh copy of the dehydrated Mainnet state. Use it as `sdkState` of a report fixture
 */
export function loadFixtureState(): TypedSDKState {
  const content = gunzipSync(readFileSync(FIXTURE_URL)).toString("utf-8");
  return json_parse(content) as TypedSDKState;
}

/**
 * SDK hydrated from the fixture state, with no RPC behind it.
 * `patch` changes the raw state before it is hydrated, for a condition the snapshot does not have
 */
export function loadFixtureSdk(
  patch?: (state: TypedSDKState) => void,
): TypedSDK {
  const state = loadFixtureState();
  patch?.(state);
  const sdk = new OnchainSDK(
    state.network,
    { transport: offlineTransport },
    { plugins: { accounts: new AccountsPlugin() } },
  );
  sdk.hydrate(state);
  return sdk;
}
