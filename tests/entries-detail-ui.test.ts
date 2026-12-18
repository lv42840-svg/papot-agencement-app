import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const entriesWorkspace = readFileSync(
  new URL("../src/components/entries-workspace.tsx", import.meta.url),
  "utf-8",
);
describe("recette fiche Entrées", () => {
  it("organise la fiche en petits onglets cohérents", () => {
    expect(entriesWorkspace).toContain(
      'type EntryDetailTab = "INFO" | "AFFAIR" | "ATTACHMENTS" | "HISTORY"',
    );
    expect(entriesWorkspace).toContain("Informations");
    expect(entriesWorkspace).toContain("Affaire");
    expect(entriesWorkspace).toContain("Pièces jointes");
    expect(entriesWorkspace).toContain("Historique");
    expect(entriesWorkspace).toContain("entriesDetailTabs");
  });

  it("ne présente qu’un seul rattachement client et chantier dans Entrées", () => {
    expect(entriesWorkspace).toContain("<EntryLinkEditor");
    expect(entriesWorkspace).toContain('action: "updateLink"');
    expect(entriesWorkspace).not.toContain("<TaskCommercialBridge");
  });

  it("montre une miniature d'image et permet de l'agrandir", () => {
    expect(entriesWorkspace).toContain("entriesAttachmentThumbnail");
    expect(entriesWorkspace).toContain("Voir l’image en grand");
    expect(entriesWorkspace).toContain("entriesImageLightbox");
    expect(entriesWorkspace).toContain('aria-modal="true"');
  });
});
