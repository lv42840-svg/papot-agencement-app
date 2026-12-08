import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { IntercompanyWorkspace } from "@/components/intercompany-workspace";
import { requireUser } from "@/lib/auth/session";
import { canViewIntercompany } from "@/lib/intercompany/access";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";

export const dynamic = "force-dynamic";

export default async function IntercompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ chantierId?: string | string[] }>;
}) {
  const user = await requireUser();
  if (!sharedIntercompanyAvailable() || !(await canViewIntercompany(user)))
    redirect("/desktop-ready");
  const { chantierId } = await searchParams;
  const initialProjectId = typeof chantierId === "string" ? chantierId : undefined;
  return (
    <DesktopAppShell>
      <IntercompanyWorkspace initialProjectId={initialProjectId} />
    </DesktopAppShell>
  );
}
