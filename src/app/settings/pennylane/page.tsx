import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { canManageSettings } from "@/lib/auth/settings-access";
import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { PennylaneSettingsWorkspace } from "@/components/pennylane-settings-workspace";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function PennylaneSettingsPage() {
  const user = await requireUser();
  if (!(await canManageSettings(user))) redirect("/desktop-ready");

  return (
    <DesktopAppShell>
      <SettingsSectionNav
        active="pennylane"
        canManageUsers={user.canManagePermissions}
        intercompanyAvailable={sharedIntercompanyAvailable()}
      />
      <PennylaneSettingsWorkspace />
    </DesktopAppShell>
  );
}
