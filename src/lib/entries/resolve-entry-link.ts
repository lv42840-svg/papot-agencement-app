import "server-only";
import { hasModuleAccess } from "@/lib/auth/permissions";
import { chantierClientId } from "@/lib/chantiers/client-link";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { isCommercialClosed } from "@/lib/commercial/domain";

export async function resolveEntryLink(
  userId: string,
  input: { clientId?: string | null; commercialCaseId?: string | null; chantierId?: string | null },
) {
  const chantierId = input.chantierId ?? null;
  let commercialCaseId = input.commercialCaseId ?? null;
  let clientId = input.clientId ?? null;
  if (chantierId) {
    if (!(await hasModuleAccess(userId, "chantiers", "READ"))) throw new Error("MODULE_FORBIDDEN");
    const { chantiers } = await createChantiersRepository().load();
    const chantier = chantiers.find((item) => item.id === chantierId && item.status === "ACTIVE");
    if (!chantier) throw new Error("CHANTIER_NOT_FOUND");
    commercialCaseId = chantier.sourceCommercialCaseId;
    const origin =
      !chantier.clientId && commercialCaseId
        ? (await createCommercialRepository().load()).cases.find(
            (item) => item.id === commercialCaseId,
          )
        : undefined;
    clientId = chantierClientId(chantier, origin);
  } else {
    if (clientId) {
      const repository = await createClientsRepository();
      const { clients } = await repository.load();
      if (!clients.some((item) => item.id === clientId && !item.isArchived))
        throw new Error("CLIENT_NOT_FOUND");
    }
    if (commercialCaseId) {
      const { cases } = await createCommercialRepository().load();
      const affair = cases.find(
        (item) => item.id === commercialCaseId && !isCommercialClosed(item),
      );
      if (!affair) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
      if (affair.clientId) clientId = affair.clientId;
    }
  }
  return { clientId, commercialCaseId, chantierId };
}
