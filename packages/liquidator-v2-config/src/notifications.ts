import { NotificationConfig } from "@gearbox-protocol/cli-utils";
import { z } from "zod/v4";

export const NotificationsConfig = z.object({
  notifications: z.array(NotificationConfig).optional().default([]),
});
