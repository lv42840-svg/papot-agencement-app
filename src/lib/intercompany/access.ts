import "server-only";

import { listSpecialPermissions } from "@/lib/auth/permissions";
import type { CurrentUser } from "@/lib/auth/session";

type User = Pick<CurrentUser, "id" | "canManagePermissions" | "mustChangePassword">;

export async function intercompanyAccess(user: User) {
  if (user.mustChangePassword) return { canRead: false, canWrite: false };
  if (user.canManagePermissions) return { canRead: true, canWrite: true };
  const permissions = await listSpecialPermissions(user.id);
  const canWrite = permissions.includes("intercompany.write");
  return { canRead: canWrite || permissions.includes("intercompany.view"), canWrite };
}

export async function canViewIntercompany(user: User) {
  return (await intercompanyAccess(user)).canRead;
}
