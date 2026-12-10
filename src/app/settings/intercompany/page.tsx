import { canManageSettings } from "@/lib/auth/settings-access";
import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { IntercompanyRateSettings } from "@/components/intercompany-rate-settings";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { requireUser } from "@/lib/auth/session";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";

export const dynamic = "force-dynamic";

export default async function IntercompanySettingsPage() {
  const user = await requireUser();
  if (!(await canManageSettings(user)) || !sharedIntercompanyAvailable())
    redirect("/desktop-ready");
  return (
    <DesktopAppShell>
      <SettingsSectionNav
        active="intercompany"
        canManageUsers={user.canManagePermissions}
        intercompanyAvailable={sharedIntercompanyAvailable()}
      />
      <IntercompanyRateSettings />
    </DesktopAppShell>
  );
}
