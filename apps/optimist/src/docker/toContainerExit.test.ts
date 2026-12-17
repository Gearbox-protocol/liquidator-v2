import type { ContainerInspectInfo } from "dockerode";
import { describe, expect, it } from "vitest";

import { toContainerExit } from "./toContainerExit";

function state(
  patch: Partial<ContainerInspectInfo["State"]>,
): ContainerInspectInfo["State"] {
  return {
    Status: "running",
    Running: true,
    Paused: false,
    Restarting: false,
    OOMKilled: false,
    Dead: false,
    Pid: 42,
    ExitCode: 0,
    Error: "",
    StartedAt: "2026-12-16T13:00:00.000000000Z",
    FinishedAt: "0001-01-01T00:00:00Z",
    ...patch,
  };
}

describe("toContainerExit", () => {
  it.each(["created", "running", "paused", "restarting"])(
    "returns undefined while the container is %s",
    status => {
      expect(toContainerExit(state({ Status: status }))).toBeUndefined();
    },
  );

  it("maps an exited container", () => {
    expect(
      toContainerExit(
        state({
          Status: "exited",
          Running: false,
          Pid: 0,
          ExitCode: 137,
          FinishedAt: "2026-12-16T13:01:02.123456789Z",
        }),
      ),
    ).toEqual({
      exitCode: 137,
      oomKilled: false,
      finishedAt: new Date("2026-12-16T13:01:02.123Z"),
    });
  });

  it("keeps the OOMKilled flag", () => {
    expect(
      toContainerExit(
        state({
          Status: "exited",
          Running: false,
          OOMKilled: true,
          ExitCode: 137,
          FinishedAt: "2026-12-16T13:01:02Z",
        }),
      ),
    ).toMatchObject({ exitCode: 137, oomKilled: true });
  });

  it.each(["dead", "removing"])("treats a %s container as exited", status => {
    expect(
      toContainerExit(
        state({
          Status: status,
          Running: false,
          ExitCode: 1,
          FinishedAt: "2026-12-16T13:01:02Z",
        }),
      ),
    ).toEqual({
      exitCode: 1,
      oomKilled: false,
      finishedAt: new Date("2026-12-16T13:01:02Z"),
    });
  });
});
