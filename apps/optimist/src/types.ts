import type { NetworkType, OnchainSDK } from "@gearbox-protocol/sdk/onchain";
import type { AccountsPlugin } from "@gearbox-protocol/sdk/plugins/accounts";
import type { Address } from "viem";

import type { TrackFile } from "./parseTrackFile";

export interface TrackResult extends TrackFile {
  /**
   * Id to distinguish say full and partial TS liquidators
   */
  id: string;
  /**
   * Human-readable track name
   */
  name: string;
  /**
   * Actually used liquidator image version
   */
  version: string;
  start: Date;
  end: Date;
  /**
   * Error thrown by optimist while running the track or reading its results
   */
  error?: string;
}

export interface ITrack {
  id: string;
  status: string;
  completed: boolean;
  run: (blockNumber: bigint) => Promise<TrackResult>;
}

export interface CreditManagerSlice {
  addr: Address;
  name: string;
  underlying: Address;
}

export type TypedSDK = OnchainSDK<{
  readonly accounts: AccountsPlugin;
}>;
