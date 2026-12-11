import { ChantierWorkspace } from "@/components/chantier-workspace";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { requireUser } from "@/lib/auth/session";
import { canViewIntercompany } from "@/lib/intercompany/access";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";

export const dynamic = "force-dynamic";

export default async function ChantierPage({
  params,
}: {
  params: Promise<{ chantierId: string }>;
}) {
  const [{ chantierId }, user] = await Promise.all([params, requireUser()]);
  return (
    <DesktopAppShell>
      <ChantierWorkspace
        chantierId={chantierId}
        canViewQuoteDisbursement={user.canManagePermissions}
        canViewIntercompany={sharedIntercompanyAvailable() && (await canViewIntercompany(user))}
      />
    </DesktopAppShell>
  );
}
