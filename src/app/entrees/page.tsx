import { DesktopAppShell } from "@/components/desktop-app-shell";
import { EntriesWorkspace } from "@/components/entries-workspace";

export const dynamic = "force-dynamic";

export default async function EntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ entree?: string | string[] }>;
}) {
  const { entree } = await searchParams;
  return (
    <DesktopAppShell>
      <EntriesWorkspace focusEntryId={typeof entree === "string" ? entree : undefined} />
    </DesktopAppShell>
  );
}
