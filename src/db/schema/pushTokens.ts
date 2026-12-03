import { pgTable, serial, integer, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { appUsersTable } from "./appUsers";

// One active push token per user — a reinstall or new device upserts over
// the old row via POST /users/me/push-token, rather than accumulating one
// row per device. `token` is also unique on its own: if the same physical
// device token previously belonged to a different user (e.g. a shared
// device, or someone logging into a different account on the same phone),
// the route reassigns it rather than letting the unique constraint reject
// the upsert.
export const pushTokensTable = pgTable("push_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().unique().references(() => appUsersTable.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  platform: text("platform").notNull(), // "ios" | "android"
  language: text("language").notNull(), // "en" | "ar"
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertPushTokenSchema = createInsertSchema(pushTokensTable).omit({ id: true, updatedAt: true });
export type InsertPushToken = z.infer<typeof insertPushTokenSchema>;
export type PushToken = typeof pushTokensTable.$inferSelect;
