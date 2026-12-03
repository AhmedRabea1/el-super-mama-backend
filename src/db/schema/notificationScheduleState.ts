import { pgTable, serial, integer } from "drizzle-orm/pg-core";

// Single-row table tracking which message in the NOTIFICATIONS rotation
// (src/lib/pushNotifications.ts) was sent last, so the scheduled job knows
// which one to send next. No seed row is required — the scheduler creates
// it lazily on first run (see getNextNotificationIndex).
export const notificationScheduleStateTable = pgTable("notification_schedule_state", {
  id: serial("id").primaryKey(),
  lastSentIndex: integer("last_sent_index").notNull().default(-1),
});

export type NotificationScheduleState = typeof notificationScheduleStateTable.$inferSelect;
