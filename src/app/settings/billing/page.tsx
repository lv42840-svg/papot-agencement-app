import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { SettingsSectionNav } from "@/components/settings-section-nav";
import { BillingNumberingSettings } from "@/components/billing-numbering-settings";
import { BillingTitlesSettings } from "@/components/billing-titles-settings";
import { requireUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function BillingSettingsPage() {
  const user = await requireUser();
  if (!user.canManagePermissions) redirect("/desktop-ready");
  return (
    <DesktopAppShell>
      <SettingsSectionNav active="billing" />
      <BillingNumberingSettings />
      <BillingTitlesSettings />
    </DesktopAppShell>
  );
}
