import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { canManageSettings } from "@/lib/auth/settings-access";
import { redirect } from "next/navigation";
import { CompanyProfileWorkspace } from "@/components/company-profile-workspace";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function CompanySettingsPage() {
  const user = await requireUser();
  if (!(await canManageSettings(user))) redirect("/desktop-ready");

  return (
    <DesktopAppShell>
      <SettingsSectionNav
        active="company"
        canManageUsers={user.canManagePermissions}
        intercompanyAvailable={sharedIntercompanyAvailable()}
      />
      <CompanyProfileWorkspace />
    </DesktopAppShell>
  );
}
