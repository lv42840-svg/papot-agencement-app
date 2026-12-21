import { describe, expect, it } from "vitest";
import { chantierClientId, hasDifferentClientLabel } from "@/lib/chantiers/client-link";
import { createDirectChantier } from "@/lib/chantiers/create-direct";
import { createInitialChantiersPayload } from "@/lib/chantiers/domain";
import { applyChantierMutation, chantierMutationSchema } from "@/lib/chantiers/mutations";
import { clientRecordSchema } from "@/lib/clients/domain";

const actor = { userId: "11111111-1111-4111-8111-111111111111", displayName: "Admin test" };
const wrongId = "22222222-2222-4222-8222-222222222222";
const rightId = "33333333-3333-4333-8333-333333333333";
const sourceCommercialCaseId = "44444444-4444-4444-8444-444444444444";
const chantierId = "55555555-5555-4555-8555-555555555555";
const date = new Date("2026-12-01T10:00:00Z");
function client(id: string, companyName: string, email: string) {
  return clientRecordSchema.parse({
    id,
    type: "AUTRE",
    companyName,
    email,
    firstName: "",
    lastName: "",
    phone: "",
    addressLine1: "",
    addressLine2: "",
    postalCode: "",
    city: "",
    siret: "",
    paymentTerms: "",
    notes: "",
    contacts: [],
    isArchived: false,
    archivedAt: null,
    createdByName: actor.displayName,
    updatedByName: actor.displayName,
    createdAt: date.toISOString(),
    updatedAt: date.toISOString(),
  });
}

describe("rattachements clients", () => {
  it("applique la priorité chantier et n’extrapole pas à partir d’un libellé", () => {
    expect(chantierClientId({ clientId: rightId }, { clientId: wrongId })).toBe(rightId);
    expect(chantierClientId({}, { clientId: wrongId })).toBe(wrongId);
    expect(chantierClientId({ clientName: "Client A" })).toBeNull();
    expect(hasDifferentClientLabel("CLIENT A", "Client B")).toBe(true);
    expect(hasDifferentClientLabel("Ébeniste Loire", "SAS Ebeniste-Loire")).toBe(false);
  });

  it("corrige seulement le chantier et garde le lien commercial", () => {
    const source = createDirectChantier(
      createInitialChantiersPayload(),
      { requestId: chantierId, clientId: wrongId, name: "Chantier exemple" },
      client(wrongId, "Société B", "wrong@example.test"),
      actor.displayName,
      date,
    ).payload;
    Object.assign(source.chantiers[0], {
      sourceCommercialCaseId,
      siteLabel: "Lieu préservé",
      clientName: "Société A",
    });

    const unrelated = chantierMutationSchema.parse({
      action: "updateDetails",
      chantierId,
      name: "Chantier",
      clientName: "Nom incohérent",
    });
    expect(applyChantierMutation(source, unrelated, actor).payload.chantiers[0]).toMatchObject({
      clientId: wrongId,
      clientName: "Société A",
      sourceCommercialCaseId,
    });

    const input = chantierMutationSchema.parse({
      action: "relinkClient",
      chantierId,
      clientId: rightId,
    });
    expect(() => applyChantierMutation(source, input, actor)).toThrow("CHANTIER_CLIENT_NOT_FOUND");
    const verified = client(rightId, "Société A", "right@example.test");
    expect(() =>
      applyChantierMutation(source, input, actor, date, undefined, {
        ...verified,
        isArchived: true,
      }),
    ).toThrow("CHANTIER_CLIENT_NOT_FOUND");
    const { payload } = applyChantierMutation(source, input, actor, date, undefined, verified);
    expect(payload.chantiers[0]).toMatchObject({
      clientId: rightId,
      clientName: "Société A",
      companyName: "Société A",
      sourceCommercialCaseId,
      siteLabel: "Lieu préservé",
      contactEmail: "right@example.test",
      history: expect.arrayContaining([
        expect.objectContaining({ summary: expect.stringContaining("Fiche client sélectionnée") }),
      ]),
    });
    expect(source.chantiers[0].clientId).toBe(wrongId);
  });
});
