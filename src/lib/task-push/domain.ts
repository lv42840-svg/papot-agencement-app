import { isTechnicalAccount } from "@/lib/auth/account-kind";
import { z } from "zod";
import { normalizePersonName, type EntryRecord } from "@/lib/entries/domain";

export const taskIdSchema = z.string().uuid();

export function taskFocusHref(id: string) {
  return `/tasks?focus=${encodeURIComponent(taskIdSchema.parse(id))}`;
}

export function isAllowedPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    return (
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname !== "/" &&
      (host === "fcm.googleapis.com" ||
        host === "updates.push.services.mozilla.com" ||
        host === "push.apple.com" ||
        host.endsWith(".push.apple.com"))
    );
  } catch {
    return false;
  }
}

export const taskPushSubscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(isAllowedPushEndpoint),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}=?$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}={0,2}$/),
  }),
});
export type TaskPushSubscription = z.infer<typeof taskPushSubscriptionSchema>;

type AssignmentRow = Pick<EntryRecord, "id" | "status" | "assigneeName">;
export type TaskAssignment = { entryId: string; assigneeKey: string };

export function newTaskAssignments(
  before: readonly AssignmentRow[],
  after: readonly AssignmentRow[],
): TaskAssignment[] {
  const prior = new Map(
    before
      .filter((entry) => entry.status === "ASSIGNED" && entry.assigneeName)
      .map((entry) => [entry.id, normalizePersonName(entry.assigneeName!)]),
  );
  return after.flatMap((entry) => {
    if (entry.status !== "ASSIGNED" || !entry.assigneeName) return [];
    const key = normalizePersonName(entry.assigneeName);
    return key && key !== prior.get(entry.id) ? [{ entryId: entry.id, assigneeKey: key }] : [];
  });
}

type TaskPushUser = {
  specialPermissions?: readonly string[];
  id: string;
  displayName: string;
  isActive: boolean;
  mustChangePassword: boolean;
  modulePermissions: Record<string, unknown>;
};

export function taskPushRecipient(key: string, users: readonly TaskPushUser[], actorId: string) {
  const matches = users.filter(
    (user) => user.isActive && normalizePersonName(user.displayName) === key,
  );
  const user = matches.length === 1 ? matches[0] : undefined;
  return user &&
    !isTechnicalAccount(user) &&
    user.id !== actorId &&
    !user.mustChangePassword &&
    user.modulePermissions.capture
    ? user.id
    : null;
}
