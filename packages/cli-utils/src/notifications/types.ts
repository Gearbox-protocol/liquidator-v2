import type { Markdown } from "@vlad-yakovlev/telegram-md";

export type NotificationSeverity = "alert" | "notification";

/**
 * Notification that can be deduplicated
 */
export interface IDedupableNotification {
  /**
   * Messages with the same dedupe key will be throttled to avoid spam
   * If not provided, the message will not be throttled
   */
  dedupeKey?: string;
  /**
   * Function to calculate the wait time between deduped messages
   * If not provided, the default backoff will be used
   */
  throttleFn?: ThrottleFn;
  /**
   * Plaintext notification message
   */
  plain: string;
  /**
   * Optional markdown verison of notification message
   */
  md?: Markdown;
}

/**
 * Function to calculate the wait time between deduped messages
 * @param prevWaitMs The wait time of the previous message, 0 for the first message
 * @returns The wait time for the next message in milliseconds
 */
export type ThrottleFn = (prevWaitMs: number) => number;

/**
 * A notification message: a plain string, or a notification with optional markdown and deduplication
 */
export type NotificationLike = string | IDedupableNotification;

/**
 * Notification service with deduplication
 */
export interface INotificationService {
  /**
   * Send an alert to Signl
   * @param message
   * @param dedupeKey
   *   Messages with the same dedupe key will be throttled to avoid spam
   *   If not provided, the message will not be throttled
   * @returns
   */
  signl: (message: string, dedupeKey?: string) => void;
  /**
   * Sends high priority notification
   * @param message
   * @returns
   */
  alert: (message: NotificationLike) => void;
  /**
   * Sends low priority notification
   * @param message
   * @returns
   */
  notify: (message: NotificationLike) => void;
}

export interface INotifier {
  /**
   * Sends notification
   * @param message
   * @returns
   */
  notify: (
    message: IDedupableNotification,
    severity: NotificationSeverity,
  ) => void;
}
