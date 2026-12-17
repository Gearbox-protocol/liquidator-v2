import { describe, expect, it } from "vitest";

import { Config } from "./schema";

const target = {
  type: "telegram",
  token: "bot-token",
  alertsChannel: "-100",
  notificationsChannel: "-200",
};

function parseNotifications(notifications: unknown): boolean {
  return Config.safeParse({
    executionId: "exec",
    network: "Mainnet",
    originRPC: "http://localhost:8545",
    liquidators: [],
    containerOutDir: "/out",
    hostOutDir: "/out",
    notifications,
  }).success;
}

describe("Config notifications", () => {
  it("is optional", () => {
    expect(parseNotifications(undefined)).toBe(true);
  });

  it("accepts a single target", () => {
    expect(parseNotifications(target)).toBe(true);
  });

  it("rejects a list of targets", () => {
    expect(parseNotifications([target])).toBe(false);
  });
});
