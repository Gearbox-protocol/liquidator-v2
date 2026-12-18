import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationsService } from "./NotificationsService.js";
import type { IDedupableNotification, NotificationSeverity } from "./types.js";

const telegramSpy = vi.fn();

const FIRST_BOT_TOKEN = "first-token";
const SECOND_BOT_TOKEN = "second-token";
const SIGNL_API_KEY = "test-signl-api-key-12345";
const SIGNL_TEAM_ID = "test-team-id-67890";

// Mock TelegramNotifier before importing the service
vi.mock("./TelegramNotifier", () => {
  return {
    TelegramNotifier: class {
      public readonly token: CensoredString;
      constructor(opts: { token: CensoredString }) {
        this.token = opts.token;
      }

      notify(
        message: IDedupableNotification,
        severity: NotificationSeverity,
      ): void {
        telegramSpy(this.token.value, message, severity);
      }
    },
  };
});

import { CensoredString } from "../CensoredString.js";

let notificationsService: NotificationsService;

beforeEach(() => {
  vi.clearAllMocks();
  notificationsService = new NotificationsService({
    notifications: [
      {
        type: "telegram",
        token: new CensoredString(FIRST_BOT_TOKEN),
        alertsChannel: new CensoredString("alerts"),
        notificationsChannel: new CensoredString("notifications"),
      },
    ],
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

it("should call notifier with string message", () => {
  const message = "Simple string alert";

  notificationsService.alert(message);

  expect(telegramSpy).toHaveBeenCalledTimes(1);
  expect(telegramSpy).toHaveBeenCalledWith(
    FIRST_BOT_TOKEN,
    { plain: message },
    "alert",
  );
});

it("should call notifier with IDedupableNotification", () => {
  const message: IDedupableNotification = {
    plain: "Dedupable alert",
    dedupeKey: "test-key",
  };

  notificationsService.alert(message);

  expect(telegramSpy).toHaveBeenCalledTimes(1);
  expect(telegramSpy).toHaveBeenCalledWith(FIRST_BOT_TOKEN, message, "alert");
});

it("should send every message to all configured targets", () => {
  const service = new NotificationsService({
    notifications: [
      {
        type: "telegram",
        token: new CensoredString(FIRST_BOT_TOKEN),
        alertsChannel: new CensoredString("first-alerts"),
      },
      {
        type: "telegram",
        token: new CensoredString(SECOND_BOT_TOKEN),
        alertsChannel: new CensoredString("second-alerts"),
      },
    ],
  });
  const message: IDedupableNotification = {
    plain: "Info",
    dedupeKey: "info-key",
  };

  service.notify(message);

  expect(telegramSpy).toHaveBeenCalledTimes(2);
  expect(telegramSpy).toHaveBeenNthCalledWith(
    1,
    FIRST_BOT_TOKEN,
    message,
    "notification",
  );
  expect(telegramSpy).toHaveBeenNthCalledWith(
    2,
    SECOND_BOT_TOKEN,
    message,
    "notification",
  );
});

it("should send request to Signl API", async () => {
  global.fetch = vi.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({ success: true }),
  });

  // Create service with signl config using CensoredString
  const serviceWithSignl = new NotificationsService({
    notifications: [],
    signl: {
      apiKey: new CensoredString(SIGNL_API_KEY),
      teamId: new CensoredString(SIGNL_TEAM_ID),
    },
  });

  const message = "Test alert";
  serviceWithSignl.signl(message);

  // Wait for fetch to be called and verify all parameters
  await vi.waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(
      `https://connect.signl4.com/api/v2/alerts?x-s4-api-key=${SIGNL_API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          category: "emergency",
          severity: 0,
          teamId: SIGNL_TEAM_ID,
          text: message,
          title: "GEARBOX ALERT",
        }),
      },
    );
  });
});
