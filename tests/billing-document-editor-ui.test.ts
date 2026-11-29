import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("facturation: éditeur identique au parcours devis", () => {
  it("ouvre une page dédiée après création depuis devis ou chantier", () => {
    const list = readFileSync("src/components/billing-workspace.tsx", "utf8");
    const quote = readFileSync("src/components/quote-direct-editor.tsx", "utf8");
    const site = readFileSync("src/components/chantier-workspace.tsx", "utf8");
    const page = readFileSync("src/app/facturation/[draftId]/page.tsx", "utf8");
    expect(list).toContain("router.push(");
    expect(list).toContain("Nouvelle facture depuis un chantier");
    expect(quote).toContain("/facturation?quoteId=");
    const siteBilling = readFileSync("src/components/chantier-billing-tab.tsx", "utf8");
    expect(site).toContain("ChantierBillingTab");
    expect(siteBilling).toContain("/facturation?chantierId=");
    expect(page).toContain("<BillingDocumentEditor draftId={draftId} />");
  });

  it("ouvre en facture classique et propose le pourcentage si on choisit un acompte ou une situation", () => {
    const ui = readFileSync("src/components/billing-workspace.tsx", "utf8");
    expect(ui).toContain('useState<BillingType>("STANDARD")');
    expect(ui).toContain('useState<"AMOUNT" | "PERCENT" | "LINES">("PERCENT")');
    expect(ui).toContain('setMode(e.target.value === "PROGRESS" ? "LINES" : "PERCENT")');
    expect(ui).toContain("Avancement par ligne (%)");
    expect(ui).toContain("parseBillingPercentageInput(value)");
    expect(ui).toContain("Ex. 30 (à saisir)");
    expect(ui).not.toContain('Number(value.replace(",", "."))');
    expect(ui).toContain("router.push(`/facturation/");
  });

  it("signale avant envoi une situation inférieure aux acomptes déjà préparés", () => {
    const ui = readFileSync("src/components/billing-workspace.tsx", "utf8");
    expect(ui).toContain("calculateLineProgress(data.payload, active, enteredLineRows)");
    expect(ui).toContain("BILLING_PROGRESS_TAX_ALLOCATION_UNAVAILABLE");
    expect(ui).toContain("Avancement cumulé insuffisant");
    expect(ui).toContain("Boolean(progressPreviewError)");
    expect(ui).toContain("const rows = enteredLineRows;");
  });

  it("crée depuis le chantier et présente les projets en tableau filtrable", () => {
    const ui = readFileSync("src/components/billing-workspace.tsx", "utf8");
    expect(ui).toMatch(/chantierId\s*\|\|\s*quoteId\s*\?\s*"CHANTIER"/);
    expect(ui).toContain("<BillingHubCards");
    expect(ui).toContain('tab === "HOME"');
    expect(ui).not.toContain("Nouvelle facture depuis devis");
    expect(ui).toContain("Nouvelle facture depuis un chantier");
    expect(ui).toContain("À valider");
    expect(ui).toContain('aria-label="Choisir un chantier à facturer"');
    expect(ui).toContain("filterBillingProjects(unissuedDrafts");
    expect(ui).toContain('aria-label="Filtrer par statut"');
    expect(ui).toContain('aria-label="Filtrer par chantier"');
    expect(ui).toContain('aria-label="Trier les projets de factures"');
    expect(ui).toContain('d.status === "APPROVED"');
    expect(ui).toContain("Consulter");
    expect(ui).toContain("<table");
  });

  it("permet modification, ajout, titres et réorganisation sans émettre la facture", () => {
    const ui = readFileSync("src/components/billing-document-editor.tsx", "utf8");
    const api = readFileSync("src/app/api/desktop/billing/route.ts", "utf8");
    expect(ui).toContain("Ajouter une ligne");
    expect(ui).toContain("Nouveau titre");
    expect(ui).toContain("Prix unitaire HT");
    expect(ui).toContain("Quantité ligne");
    expect(ui).toContain("Avancement");
    expect(ui).toContain("Enregistrer le projet");
    expect(ui).toContain("PROJET · NON ÉMIS");
    expect(ui).toContain("UPDATE_DOCUMENT");
    expect(api).toContain('z.literal("UPDATE_DOCUMENT")');
    expect(api).toContain("updateBillingDocument");
  });
});
