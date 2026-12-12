import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test, expect } from "@playwright/test";

test("dépose et affiche les PDF dans BE et Atelier sans mélanger les lignes", async ({
  page,
  request,
}) => {
  const account = { username: "audit-admin", password: "Isolated-test-password-2026" };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
      ...account,
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  expect((await page.request.post("/api/auth/login", { data: account })).ok()).toBe(true);
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data });
    const body = await response.json();
    expect(response.ok(), JSON.stringify(body)).toBeTruthy();
    return body;
  };
  const client = await post("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Client dépôt technique",
    siret: "12345678901234",
    addressLine1: "1 rue du Test",
    postalCode: "69000",
    city: "Lyon",
    paymentTerms: "30 jours",
  });
  const result = await post("/api/desktop/chantiers/direct", {
    requestId: randomUUID(),
    name: "Chantier test fichiers",
    clientId: client.focusClientId,
  });
  const chantierId = result.chantierId;
  // Seed the two pre-existing quote-derived rows without requiring quote PDF generation.
  // This is the disposable SQLite file created by playwright.config.ts.
  const db = new DatabaseSync(".papot-e2e/database.sqlite");
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const saved = db
      .prepare("SELECT payload_json FROM local_business_snapshots WHERE resource_key = 'chantiers'")
      .get() as { payload_json: string } | undefined;
    if (!saved) throw new Error("Missing isolated chantier fixture");
    const payload = JSON.parse(saved.payload_json);
    const chantier = payload.chantiers.find((item: { id: string }) => item.id === chantierId);
    expect(chantier).toBeTruthy();
    const now = new Date().toISOString();
    const shared = {
      name: "Meuble source",
      originKind: "QUOTE_LINE",
      originLabel: "D-TEST",
      sourceQuoteId: randomUUID(),
      sourceQuoteLineId: randomUUID(),
      installedByUs: false,
      createdAt: now,
      updatedAt: now,
    };
    const beId = randomUUID();
    chantier.operational.beItems = [{ ...shared, id: beId, status: "TODO" }];
    chantier.operational.workshopItems = [
      { ...shared, id: randomUUID(), sourceBeItemId: beId, status: "PREPARE" },
    ];
    db.prepare(
      "UPDATE local_business_snapshots SET payload_json = ?, version = version + 1 WHERE resource_key = 'chantiers'",
    ).run(JSON.stringify(payload));
  } finally {
    db.close();
  }
  await page.setContent("<h1>Plan de test</h1>");
  const finalBytes = await page.pdf();
  await page.goto(`/chantiers/${chantierId}`);
  await page.getByRole("button", { name: "Suivi chantier", exact: true }).click();
  const navigation = page.getByRole("navigation", { name: "Rubriques du suivi chantier" });
  for (const [label, mode] of [
    ["BE", "drop"],
    ["Atelier", "picker"],
  ] as const) {
    await navigation.getByRole("button", { name: new RegExp(`^${label}\\b`) }).click();
    const row = page.locator(".chantierOpRow").filter({ hasText: "Meuble source" });
    const target = row.getByRole("button", { name: "Ajouter des fichiers à Meuble source" });
    await expect(target).toBeVisible();
    const fileName = `Plan ${label}.pdf`;
    if (mode === "drop") {
      const transfer = await page.evaluateHandle(
        ({ bytes, fileName }) => {
          const data = new DataTransfer();
          data.items.add(new File([new Uint8Array(bytes)], fileName, { type: "application/pdf" }));
          return data;
        },
        { bytes: [...finalBytes], fileName },
      );
      await target.dispatchEvent("dragenter", { dataTransfer: transfer });
      await expect(row.locator(".chantierTechDropZone")).toHaveClass(/isDragging/);
      await target.dispatchEvent("drop", { dataTransfer: transfer });
      await transfer.dispose();
    } else {
      const chooser = page.waitForEvent("filechooser");
      await target.click();
      await (
        await chooser
      ).setFiles({ name: fileName, mimeType: "application/pdf", buffer: finalBytes });
    }
    await expect(row.getByRole("status")).toHaveText("Fichier déposé.");
    await row.getByRole("button", { name: `Afficher le PDF ${fileName}` }).click();
    const preview = row.getByRole("dialog", { name: "Aperçu du PDF" });
    const iframe = preview.locator("iframe");
    await expect(iframe).toHaveAttribute("src", /^blob:/);
    const signature = await iframe.evaluate(async (frame) => {
      const pdf = await fetch((frame as HTMLIFrameElement).src);
      return (await pdf.text()).slice(0, 5);
    });
    expect(signature).toBe("%PDF-");
    await preview.getByRole("button", { name: "Fermer" }).click();
    await expect(preview).not.toBeVisible();
    await expect(row.getByRole("link", { name: `Télécharger ${fileName}` })).toBeVisible();
    await expect(
      row.getByRole("button", {
        name: `Afficher le PDF Plan ${label === "BE" ? "Atelier" : "BE"}.pdf`,
      }),
    ).toHaveCount(0);
  }
});
