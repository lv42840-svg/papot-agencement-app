import "server-only";

import type { ModuleRequestContext } from "@/lib/auth/module-request-context";
import { readAuthPayload } from "@/lib/auth/store";
import { isTechnicalAccount } from "@/lib/auth/account-kind";
import type { EntriesActor } from "./mutations";

export async function buildEntriesActor(context: ModuleRequestContext): Promise<EntriesActor> {
  const auth = await readAuthPayload();

  const assignmentCandidates = auth.users
    .filter(
      (user) =>
        user.isActive && !isTechnicalAccount(user) && Boolean(user.modulePermissions.capture),
    )
    .map((user) => user.displayName);

  const notificationRecipients = auth.users
    .filter((user) => user.isActive && !isTechnicalAccount(user) && user.canManagePermissions)
    .map((user) => user.displayName);

  return {
    userId: context.user.id,
    displayName: context.user.displayName,
    canQualify: context.moduleAccess.canWrite,
    canManageTags: context.user.canManagePermissions,
    canCompleteOthers: context.user.canManagePermissions,
    assignmentCandidates,
    knownAccountNames: auth.users.map((user) => user.displayName),
    notificationRecipients,
  };
}
