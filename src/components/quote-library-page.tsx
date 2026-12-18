import { DesktopAppShell } from "@/components/desktop-app-shell";
import { LibraryWorkspace } from "@/components/library-workspace";
import { QuoteModuleNav } from "@/components/quote-module-nav";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";
import { createLibraryRepository } from "@/lib/library/create-repository";

export async function QuoteLibraryPage() {
  const context = await requireModuleRequestContext("quotes", "READ");
  const snapshot = await createLibraryRepository(context).load();

  return (
    <DesktopAppShell>
      <QuoteModuleNav active="library" />
      <LibraryWorkspace initialSnapshot={snapshot} canWrite={context.moduleAccess.canWrite} />
    </DesktopAppShell>
  );
}
