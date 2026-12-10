import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { canManageSettings } from "@/lib/auth/settings-access";
import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { ChantierFolderRepairWorkspace } from "@/components/chantier-folder-repair-workspace";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function ChantierFoldersSettingsPage() {
  const user = await requireUser();
  if (!(await canManageSettings(user))) redirect("/desktop-ready");
  return (
    <DesktopAppShell>
      <SettingsSectionNav
        active="chantiers"
        canManageUsers={user.canManagePermissions}
        intercompanyAvailable={sharedIntercompanyAvailable()}
      />
      <ChantierFolderRepairWorkspace />
    </DesktopAppShell>
  );
}
