import "server-only";

import { hasModuleAccess } from "@/lib/auth/permissions";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";

export async function canManageSettings(
  user: Pick<CurrentUser, "id" | "canManagePermissions" | "mustChangePassword">,
) {
  return (
    !user.mustChangePassword &&
    (user.canManagePermissions || (await hasModuleAccess(user.id, "settings", "WRITE")))
  );
}

/** Business settings only. Account, permissions and session management retain their own guard. */
export async function requireSettingsManager(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("AUTH_REQUIRED");
  if (user.mustChangePassword) throw new Error("PASSWORD_CHANGE_REQUIRED");
  if (!(await canManageSettings(user))) throw new Error("ADMIN_FORBIDDEN");
  return user;
}
