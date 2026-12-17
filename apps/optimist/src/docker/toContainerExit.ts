import type { ContainerExit } from "@gearbox-protocol/liquidator-v2-config";
import type { ContainerInspectInfo } from "dockerode";

/**
 * Container statuses in which the process has not exited yet.
 * The others are "exited", "dead" and "removing"
 */
const NOT_EXITED = new Set(["created", "running", "paused", "restarting"]);

/**
 * Maps the state from `docker inspect` to the final state of a container
 * @returns `undefined` while the container has not exited
 */
export function toContainerExit(
  state: ContainerInspectInfo["State"],
): ContainerExit | undefined {
  if (NOT_EXITED.has(state.Status)) {
    return undefined;
  }
  return {
    exitCode: state.ExitCode,
    oomKilled: state.OOMKilled,
    finishedAt: new Date(state.FinishedAt),
  };
}
