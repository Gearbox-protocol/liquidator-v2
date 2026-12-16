import type { ContainerExit } from "@gearbox-protocol/liquidator-v2-config";

export interface AnvilOptions {
  trackId: string;
  forkURL: string;
  blockNumber: bigint;
  image: string;
  disableRateLimit?: boolean;
  anvilMemoryLimit?: number;
}

export interface ContainerInfo {
  id: string;
  imageVersion: string;
}

export interface WaitContainersResult {
  containerId: string;
  exit: ContainerExit;
}
