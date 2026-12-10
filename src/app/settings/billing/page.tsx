import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { canManageSettings } from "@/lib/auth/settings-access";
import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { BillingNumberingSettings } from "@/components/billing-numbering-settings";
import { BillingTitlesSettings } from "@/components/billing-titles-settings";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function BillingSettingsPage() {
  const user = await requireUser();
  if (!(await canManageSettings(user))) redirect("/desktop-ready");
  return (
    <DesktopAppShell>
      <SettingsSectionNav
        active="billing"
        canManageUsers={user.canManagePermissions}
        intercompanyAvailable={sharedIntercompanyAvailable()}
      />
      <BillingNumberingSettings />
      <BillingTitlesSettings />
    </DesktopAppShell>
  );
}
