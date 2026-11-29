import { redirect } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { DirectChantierForm } from "@/components/direct-chantier-form";
import { hasModuleAccess } from "@/lib/auth/permissions";
import { requireUser } from "@/lib/auth/session";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";

export const dynamic = "force-dynamic";

export default async function NewChantierPage() {
  const user = await requireUser();
  if (
    !(await hasModuleAccess(user.id, "chantiers", "WRITE")) ||
    !(await hasModuleAccess(user.id, "clients", "READ"))
  )
    redirect("/chantiers");
  const data = await (await createClientsRepository()).load();
  const clients = data.clients
    .filter((client) => !client.isArchived)
    .map((client) => ({
      id: client.id,
      label: [clientDisplayName(client), client.city].filter(Boolean).join(" · "),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
  return (
    <DesktopAppShell>
      <DirectChantierForm clients={clients} />
    </DesktopAppShell>
  );
}
