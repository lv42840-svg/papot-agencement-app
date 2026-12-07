import { expect, test } from "@playwright/test";

test("un nouveau bon de commande ne reprend aucun chantier", async ({ page, request }) => {
  const account = {
    username: "audit-admin",
    password: "Isolated-test-password-2026",
  };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
      ...account,
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data });
    const body = await response.json();
    expect(response.ok(), JSON.stringify(body)).toBeTruthy();
    return body;
  };
  const client = await post("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Client BC test",
    addressLine1: "2 rue du Test",
    postalCode: "69000",
    city: "Lyon",
    siret: "12345678901235",
    paymentTerms: "30 jours",
  });
  const firstSite = await post("/api/desktop/chantiers/direct", {
    requestId: "fe9e8048-d614-496c-93e6-7302bd3552de",
    name: "Chantier BC Alpha",
    clientId: client.focusClientId,
  });
  const secondSite = await post("/api/desktop/chantiers/direct", {
    requestId: "5b2bf3e0-e44f-46a1-be64-27ef5ea18524",
    name: "Chantier BC Bravo",
    clientId: client.focusClientId,
  });
  await page.goto("/achats");
  const destination = page.getByLabel("Destination du BC rapide ligne 1");
  const amount = page.getByLabel("Montant HT ligne chantier, SAV ou frais généraux 1");
  const save = page.getByRole("button", { name: "Enregistrer le BC (engagement)" });
  const quick = page.getByRole("button", { name: "BC rapide · Montant global" });
  const detailed = page.getByRole("button", { name: "BC détaillé · Articles" });
  const chantierChecks = page.getByRole("group", {
    name: "Chantier du BC détaillé (choix unique)",
  });
  const saved = page.getByText("enregistré comme coût engagé", { exact: false });

  await expect(destination).toHaveValue("");
  await expect(destination.locator("option", { hasText: "Chantier BC Alpha" })).toHaveCount(1);
  await page.getByLabel("Fournisseur du BC").fill("Fournisseur test");
  await amount.fill("25");
  await save.click();
  await expect(page.getByText("Indique une destination distincte", { exact: false })).toBeVisible();

  await destination.selectOption(firstSite.chantierId);
  await page.getByRole("checkbox", { name: /Chantier BC Bravo/ }).check();
  await page.getByRole("button", { name: "Ajouter les destinations sélectionnées (1)" }).click();
  await page.getByLabel("Montant HT ligne chantier, SAV ou frais généraux 2").fill("30");
  await save.click();
  await expect(saved).toBeVisible();
  await expect(destination).toHaveValue("");
  await expect(amount).toHaveValue("");
  await expect(page.getByLabel("Destination du BC rapide ligne 2")).toHaveCount(0);

  await destination.selectOption(firstSite.chantierId);
  await detailed.click();
  const selectedCheckboxes = chantierChecks.locator("input:checked");
  await expect(selectedCheckboxes).toHaveCount(0);
  await chantierChecks.getByRole("checkbox", { name: /Chantier BC Bravo/ }).check();
  await page.getByLabel("Désignation ligne 1").fill("Article test");
  await page.getByLabel("Prix unitaire ligne 1").fill("45");
  await save.click();
  await expect(page.getByLabel("Prix unitaire ligne 1")).toHaveValue("");
  await expect(selectedCheckboxes).toHaveCount(0);
  await quick.click();
  await expect(destination).toHaveValue("");

  await page.goto("/achats?chantierId=" + secondSite.chantierId);
  await expect(destination).toHaveValue(secondSite.chantierId);
  await page.getByLabel("Fournisseur du BC").fill("Fournisseur test");
  await amount.fill("15");
  await save.click();
  await expect(saved).toBeVisible();
  await expect(destination).toHaveValue("");
  await detailed.click();
  await expect(selectedCheckboxes).toHaveCount(0);
  await expect(page.getByLabel("Filtrer les BC par chantier, SAV ou frais généraux")).toHaveValue(
    secondSite.chantierId,
  );
});
