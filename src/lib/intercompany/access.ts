import "server-only";

import { hasSpecialPermission } from "@/lib/auth/permissions";
import type { CurrentUser } from "@/lib/auth/session";

export function canViewIntercompany(
  user: Pick<CurrentUser, "id" | "canManagePermissions" | "mustChangePassword">,
) {
  return (
    !user.mustChangePassword &&
    (user.canManagePermissions || hasSpecialPermission(user.id, "intercompany.view"))
  );
}
