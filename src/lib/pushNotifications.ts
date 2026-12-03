import { schedule } from "node-cron";
import { eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { pushTokensTable, notificationScheduleStateTable } from "../db";

// Hardcoded rotation — easiest to edit via a code deploy, no admin UI needed.
const NOTIFICATIONS: { en: string; ar: string }[] = [
  { en: "Don't forget today's workout! 💪", ar: "لا تنسِ تمرين اليوم! 💪" },
  { en: "Stay hydrated — log your water intake today", ar: "حافظي على رطوبتك — سجلي كمية المياه اليوم" },
  { en: "How are you feeling today? Check in now", ar: "كيف تشعرين اليوم؟ سجلي حالتك الآن" },
  { en: "See your baby's development this week", ar: "تابعي تطور طفلك هذا الأسبوع" },
  { en: "Log today's meals to stay on track", ar: "سجلي وجبات اليوم للحفاظ على تقدمك" },
];

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// Advances the rotation and persists the new index. Lazily creates the
// single state row on first run — no seed migration needed.
async function advanceNotificationIndex(): Promise<{ en: string; ar: string }> {
  const [state] = await db.select().from(notificationScheduleStateTable).limit(1);
  const nextIndex = ((state?.lastSentIndex ?? -1) + 1) % NOTIFICATIONS.length;

  if (state) {
    await db
      .update(notificationScheduleStateTable)
      .set({ lastSentIndex: nextIndex })
      .where(eq(notificationScheduleStateTable.id, state.id));
  } else {
    await db.insert(notificationScheduleStateTable).values({ lastSentIndex: nextIndex });
  }

  return NOTIFICATIONS[nextIndex];
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

async function sendBatch(rows: { token: string; language: string }[], message: { en: string; ar: string }): Promise<void> {
  const payload = rows.map((row) => ({
    to: row.token,
    title: "El Super Mama",
    body: row.language === "ar" ? message.ar : message.en,
    sound: "default",
  }));

  const expoRes = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });

  if (!expoRes.ok) {
    console.error("[pushNotifications] Expo push request failed:", expoRes.status, await expoRes.text());
    return;
  }

  const result = (await expoRes.json()) as { data?: ExpoTicket[] };
  const tickets = result.data ?? [];

  // Tickets come back in the same order as the request array, so index i
  // corresponds to rows[i].
  const staleTokens: string[] = [];
  tickets.forEach((ticket, i) => {
    if (ticket.status !== "error") return;
    if (ticket.details?.error === "DeviceNotRegistered") {
      staleTokens.push(rows[i].token);
    } else {
      console.error("[pushNotifications] Expo ticket error:", ticket.message, "token:", rows[i].token);
    }
  });

  if (staleTokens.length > 0) {
    await db.delete(pushTokensTable).where(inArray(pushTokensTable.token, staleTokens));
    console.log(`[pushNotifications] Removed ${staleTokens.length} stale (DeviceNotRegistered) token(s)`);
  }
}

export async function runScheduledNotificationJob(): Promise<void> {
  try {
    const message = await advanceNotificationIndex();
    const rows = await db.select({ token: pushTokensTable.token, language: pushTokensTable.language }).from(pushTokensTable);

    if (rows.length === 0) {
      console.log("[pushNotifications] No push tokens registered, skipping send");
      return;
    }

    for (const batch of chunk(rows, EXPO_BATCH_SIZE)) {
      await sendBatch(batch, message);
    }

    console.log(`[pushNotifications] Sent "${message.en}" to ${rows.length} device(s)`);
  } catch (err) {
    console.error("[pushNotifications] Scheduled job failed:", err);
  }
}

// Two daily sends, 9:00 AM and 6:00 PM Africa/Cairo, cycling through
// NOTIFICATIONS forever — same global rotation for every user, no
// per-user tracking.
export function startNotificationScheduler(): void {
  const timezone = "Africa/Cairo";
  schedule("0 9 * * *", runScheduledNotificationJob, { timezone });
  schedule("0 18 * * *", runScheduledNotificationJob, { timezone });
  console.log("[pushNotifications] Scheduler started (09:00 and 18:00 Africa/Cairo daily)");
}
