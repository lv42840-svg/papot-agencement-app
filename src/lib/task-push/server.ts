import "server-only";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { sendNotification } from "web-push";
import { isLocalStorageMode } from "@/lib/local-db/mode";
import { getServerDbPool, runServerDbMigrations, withServerDbTransaction } from "@/lib/server-db";
import {
  taskIdSchema,
  taskPushRecipient,
  taskPushSubscriptionSchema,
  type TaskAssignment,
  type TaskPushSubscription,
} from "./domain";

export const taskPushDeviceCookie = "papot_task_push_device";

export function taskPushConfiguration() {
  if (isLocalStorageMode()) return null;
  const publicKey = process.env.PAPOT_WEB_PUSH_PUBLIC_KEY?.trim();
  const privateKey = process.env.PAPOT_WEB_PUSH_PRIVATE_KEY?.trim();
  const subject = process.env.PAPOT_WEB_PUSH_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^[\w-]{87}$/.test(publicKey) || !/^[\w-]{43}$/.test(privateKey)) return null;
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export async function activeTaskPushDevice(userId: string) {
  const id = taskIdSchema.safeParse((await cookies()).get(taskPushDeviceCookie)?.value);
  if (!id.success) return false;
  const pool = getServerDbPool();
  await runServerDbMigrations(pool);
  const result = await pool.query(
    "SELECT 1 FROM papot_task_push_subscriptions WHERE id = $1 AND user_id = $2",
    [id.data, userId],
  );
  return result.rowCount === 1;
}

export async function saveTaskPushDevice(userId: string, subscription: TaskPushSubscription) {
  const id = randomUUID();
  const jar = await cookies();
  const previous = taskIdSchema.safeParse(jar.get(taskPushDeviceCookie)?.value);
  const pool = getServerDbPool();
  await runServerDbMigrations(pool);
  await withServerDbTransaction(async (client) => {
    await client.query("SELECT id FROM papot_auth_users WHERE id = $1 FOR UPDATE", [userId]);
    if (previous.success) {
      await client.query(
        "DELETE FROM papot_task_push_subscriptions WHERE id = $1 AND user_id = $2",
        [previous.data, userId],
      );
    }
    await client.query(
      `INSERT INTO papot_task_push_subscriptions (id, user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET id = EXCLUDED.id, user_id = EXCLUDED.user_id,
         p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = NOW()`,
      [id, userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth],
    );
    await client.query(
      `DELETE FROM papot_task_push_subscriptions WHERE id IN (
         SELECT id FROM papot_task_push_subscriptions WHERE user_id = $1
         ORDER BY updated_at DESC, id DESC OFFSET 10
       )`,
      [userId],
    );
  }, pool);
  jar.set(taskPushDeviceCookie, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 365 * 24 * 3600,
  });
}

export async function removeTaskPushDevice(userId: string) {
  const jar = await cookies();
  const id = taskIdSchema.safeParse(jar.get(taskPushDeviceCookie)?.value);
  if (id.success && !isLocalStorageMode()) {
    await getServerDbPool().query(
      "DELETE FROM papot_task_push_subscriptions WHERE id = $1 AND user_id = $2",
      [id.data, userId],
    );
  }
  if (jar.has(taskPushDeviceCookie)) jar.delete(taskPushDeviceCookie);
}

export async function deliverTaskPush(assignments: readonly TaskAssignment[], actorId: string) {
  const vapidDetails = taskPushConfiguration();
  if (!vapidDetails || assignments.length === 0) return;
  const pool = getServerDbPool();
  const { rows: users } = await pool.query<{
    id: string;
    displayName: string;
    isActive: boolean;
    mustChangePassword: boolean;
    modulePermissions: Record<string, unknown>;
    specialPermissions: string[];
  }>(`
    SELECT id, display_name AS "displayName", is_active AS "isActive",
      must_change_password AS "mustChangePassword", module_permissions AS "modulePermissions",
      special_permissions AS "specialPermissions"
    FROM papot_auth_users
    WHERE is_active
  `);
  const deliver = async ({ entryId, assigneeKey }: TaskAssignment) => {
    const userId = taskPushRecipient(assigneeKey, users, actorId);
    if (!userId) return;
    const { rows } = await pool.query<{
      id: string;
      endpoint: string;
      p256dh: string;
      auth: string;
    }>(
      "SELECT id, endpoint, p256dh, auth FROM papot_task_push_subscriptions WHERE user_id = $1 LIMIT 10",
      [userId],
    );
    await Promise.all(
      rows.map(async ({ id, endpoint, p256dh, auth }) => {
        const subscription = taskPushSubscriptionSchema.safeParse({
          endpoint,
          keys: { p256dh, auth },
        });
        if (!subscription.success) return;
        try {
          await sendNotification(subscription.data, JSON.stringify({ taskId: entryId }), {
            vapidDetails,
            TTL: 3600,
            timeout: 5000,
          });
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await pool.query("DELETE FROM papot_task_push_subscriptions WHERE id = $1", [id]);
          } else {
            console.warn("[PAPOT][Task push] Provider unavailable", { status });
          }
        }
      }),
    );
  };

  // Limit concurrent requests for assignments with several linked actions.
  for (let index = 0; index < assignments.length; index += 3) {
    await Promise.all(assignments.slice(index, index + 3).map(deliver));
  }
}
