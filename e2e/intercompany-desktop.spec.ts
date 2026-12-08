import { expect, test } from "@playwright/test";

test("le chantier Agencement ouvre son tableau intersociétés et son API locale", async ({
  page,
  request,
  baseURL,
}) => {
  const guest = await request.get("/api/desktop/intercompany");
  expect(guest.status()).toBe(401);
  const credentials = {
    username: "audit-admin",
    password: "Isolated-test-password-2026",
  };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      ...credentials,
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());

  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(credentials.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  await expect(
    page
      .getByRole("navigation", { name: "Navigation principale" })
      .getByRole("link", { name: "Entre sociétés", exact: true }),
  ).toHaveAttribute("href", "/inter-societes");

  const clientCreate = await page.request.post("/api/desktop/clients", {
    data: {
      action: "create",
      type: "ENTREPRISE",
      companyName: "Client intersociétés fictif",
      addressLine1: "2 rue du Test",
      postalCode: "69000",
      city: "Lyon",
      siret: "12345678901238",
      paymentTerms: "30 jours",
    },
  });
  expect(clientCreate.ok(), await clientCreate.text()).toBeTruthy();
  const client = await clientCreate.json();
  const projectCreate = await page.request.post("/api/desktop/chantiers/direct", {
    data: {
      requestId: crypto.randomUUID(),
      name: "Chantier intersociétés fictif",
      clientId: client.focusClientId,
    },
  });
  expect(projectCreate.ok(), await projectCreate.text()).toBeTruthy();
  const { chantierId } = await projectCreate.json();
  const headers = { origin: new URL(baseURL!).origin };
  const ledger = "/api/desktop/intercompany";
  const entryId = crypto.randomUUID();
  const create = await page.request.post(ledger, {
    headers,
    data: {
      action: "CREATE",
      id: entryId,
      date: "2026-12-07",
      kind: "ADVANCE",
      payer: "LIBERAL",
      amountCents: 20_000,
      label: "Avance hors comptabilité (test)",
      projectId: chantierId,
    },
  });
  expect(create.ok(), await create.text()).toBeTruthy();
  const current = await create.json();
  const entry = current.entries.find((row: { id: string }) => row.id === entryId);
  expect(current).toMatchObject({
    entity: "LIBERAL",
    pendingBalanceCents: -20_000,
    confirmedBalanceCents: 0,
  });
  expect(entry).toMatchObject({
    createdByEntity: "LIBERAL",
    liberalProject: {
      id: chantierId,
      label: expect.stringContaining("Chantier intersociétés fictif"),
    },
    conceptProject: null,
    status: "PENDING",
  });
  const denied = await page.request.post(ledger, {
    headers,
    data: { action: "CONFIRM", id: entryId, expectedUpdatedAt: entry.updatedAt },
  });
  expect(denied.status()).toBe(403);

  await page.goto("/chantiers/" + chantierId);
  const chantierLink = page
    .locator(".chantierHeadingActions")
    .getByRole("link", { name: "Entre sociétés", exact: true });
  await expect(chantierLink).toHaveAttribute("href", "/inter-societes?chantierId=" + chantierId);
  await chantierLink.click();
  await expect(page).toHaveURL(/\/inter-societes\?chantierId=/);
  await expect(page.getByText("Avance hors comptabilité (test)", { exact: true })).toBeVisible();

  const cancel = await page.request.post(ledger, {
    headers,
    data: { action: "CANCEL", id: entryId, expectedUpdatedAt: entry.updatedAt },
  });
  expect(cancel.ok(), await cancel.text()).toBeTruthy();
  expect(await cancel.json()).toMatchObject({
    pendingBalanceCents: 0,
    entries: expect.arrayContaining([
      expect.objectContaining({ id: entryId, status: "CANCELLED" }),
    ]),
  });
});

test("le taux admin valorise les nouvelles heures entre sociétés sans recalculer les anciennes", async ({
  page,
  request,
}) => {
  const credentials = { username: "audit-admin", password: "Isolated-test-password-2026" };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      ...credentials,
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(credentials.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);

  async function setRate(rate: string) {
    await page.goto("/settings/intercompany");
    await page.getByLabel("Taux horaire (€/h)").fill(rate);
    await page.getByRole("button", { name: "Enregistrer le taux" }).click();
    await expect(page.getByRole("status")).toContainText("Taux enregistré");
  }

  await setRate("48,00");
  await page.goto("/inter-societes");
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption("HOURS");
  await page.getByLabel("Nombre d’heures").fill("2,50");
  await page.getByLabel("Motif", { exact: true }).fill("Heures intersociétés fictives");
  await page.getByRole("button", { name: "Ajouter à vérifier" }).click();
  const row = page.getByRole("row").filter({ hasText: "Heures intersociétés fictives" });
  await expect(row).toContainText("120,00");
  await expect(row).toContainText("2,5 h × 48,00");
  await setRate("55,00");
  await page.goto("/inter-societes");
  await expect(row).toContainText("120,00");
  await expect(row).toContainText("2,5 h × 48,00");
  await row.getByText("Gérer la ligne").click();
  page.once("dialog", (dialog) => void dialog.accept());
  await row.getByRole("button", { name: "Annuler la ligne", exact: true }).click();
  await expect(row.getByText("Annulé", { exact: true })).toBeVisible();
});
