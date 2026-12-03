import { test, expect } from "@playwright/test";

test("connexion, modules métier, capture sans doublon et déconnexion", async ({
  page,
  request,
}) => {
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      username: "audit-admin",
      displayName: "Audit Admin",
      email: "audit@example.test",
      password: "Isolated-test-password-2026",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("audit-admin");
  await page.getByLabel("Mot de passe", { exact: true }).fill("Isolated-test-password-2026");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  for (const path of ["/devis", "/chantiers", "/heures", "/facturation"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page).not.toHaveURL(/login/);
    await expect(page.locator("body")).not.toContainText("Application error");
    await expect(page.locator("body")).not.toContainText("Une erreur est survenue");
  }
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data });
    const body = await response.json();
    expect(response.ok(), JSON.stringify(body)).toBeTruthy();
    return body;
  };
  const client = await post("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Client audit",
    addressLine1: "1 rue du Test",
    postalCode: "69000",
    city: "Lyon",
    siret: "12345678901234",
    paymentTerms: "30 jours",
  });
  // Follow the circuit-court entry point, without touching a commercial dossier.
  await page.goto("/chantiers");
  await page.getByRole("link", { name: "Créer un chantier", exact: true }).click();
  await page.getByLabel("Client", { exact: true }).selectOption(client.focusClientId);
  await page.getByLabel("Nom du chantier").fill("Dépannage circuit court");
  await page.getByRole("button", { name: "Créer le chantier" }).click();
  await expect(page).toHaveURL(/\/chantiers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Dépannage circuit court" })).toBeVisible();
  const directChantierId = page.url().split("/").at(-1);
  const retryDirect = await post("/api/desktop/chantiers/direct", {
    requestId: directChantierId,
    name: "Dépannage circuit court",
    clientId: client.focusClientId,
  });
  expect(retryDirect.chantierId).toBe(directChantierId);
  const siteSnapshot = await (await page.request.get("/api/desktop/chantiers")).json();
  expect(
    siteSnapshot.payload.chantiers.find((site: { id: string }) => site.id === directChantierId),
  ).toMatchObject({
    sourceCommercialCaseId: null,
    clientId: client.focusClientId,
    plannedInstallDate: null,
  });
  expect(siteSnapshot.payload.chantiers).toHaveLength(1);
  const initialCommercial = await (await page.request.get("/api/desktop/commercial")).json();
  expect(initialCommercial.payload.cases).toHaveLength(0);
  const planning = await (await page.request.get("/api/desktop/planning?year=2026")).json();
  expect(planning.rows).toEqual(
    expect.arrayContaining([expect.objectContaining({ chantierId: directChantierId })]),
  );
  const directUsers = await (await page.request.get("/api/admin/users")).json();
  const directUserId = directUsers.users.find(
    (user: { username: string }) => user.username === "audit-admin",
  ).id;
  const directHours = await post("/api/desktop/planning/actual-hours", {
    action: "saveActualHoursRow",
    chantierId: directChantierId,
    userId: directUserId,
    week: "2026-W10",
    be: 0,
    workshop: 0,
    install: 1,
    expectedRevision: 0,
  });
  expect(directHours.editHistory.at(-1).after.install).toBe(1);
  await page.getByRole("button", { name: "Factures de ce chantier" }).click();
  await page.getByRole("link", { name: "Nouvelle facture" }).click();
  await page.getByRole("button", { name: "Créer une facture directe", exact: true }).click();
  await expect(page).toHaveURL(/\/facturation\/directe\/[0-9a-f-]{36}$/);
  const directEditorId = page.url().split("/").at(-1);
  const info = page.getByRole("region", { name: "Informations générales de la facture" });
  await info.getByRole("button", { name: "Modifier", exact: true }).click();
  await info.getByLabel("Conditions de règlement").selectOption("45 jours fin de mois");
  const paymentSave = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().includes("/details?mode=facture-directe"),
  );
  await info.getByRole("button", { name: "Enregistrer", exact: true }).click();
  expect((await paymentSave).status()).toBe(200);
  await expect(info.getByRole("button", { name: "Modifier", exact: true })).toBeVisible();
  await expect(info.getByText("45 jours fin de mois", { exact: true })).toBeVisible();
  // SQLite mode does not provide the PostgreSQL library repository. Exercise
  // the real shared picker and assert its payload, then persist the selected
  // component's snapshot without a library reference in this local run.
  const testLibrary = "00000000-0000-4000-8000-0000000000c1";
  let selectedFromLibrary: string | undefined;
  await page.route("**/api/desktop/library", async (route) => {
    await route.fulfill({
      json: { version: 0, payload: { schemaVersion: 1, components: [], ouvrages: [] } },
    });
  });
  await page.route("**/api/desktop/quotes?mode=facture-directe", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action === "upsertOuvrage") {
      const component = body.components[0];
      selectedFromLibrary = component?.libraryComponentId;
      delete component.libraryComponentId;
      await route.continue({ postData: JSON.stringify(body) });
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Ouvrage", exact: true }).click();
  const ouvrage = page.locator("form.quoteOuvrageEditing");
  await ouvrage.getByRole("textbox", { name: "Désignation de l’ouvrage" }).fill("Intervention");
  await ouvrage
    .getByRole("button", { name: "Ajouter un composant depuis la Bibliothèque" })
    .click();
  await ouvrage.getByPlaceholder("Rechercher un composant…").fill("Heure pose");
  await ouvrage.getByRole("button", { name: /Heure pose/ }).click();
  await ouvrage.getByLabel("Prix unitaire HT ouvrage").fill("80");
  const richSave = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/rich-text?mode=facture-directe"),
  );
  await ouvrage.getByRole("button", { name: "Enregistrer", exact: true }).click();
  expect((await richSave).status()).toBe(200);
  await expect(ouvrage).toHaveCount(0);
  await page.reload();
  await expect(info.getByText("45 jours fin de mois", { exact: true })).toBeVisible();
  expect(selectedFromLibrary).toBe(testLibrary);
  const discountField = page.getByLabel("Valeur de la remise client");
  const applyDiscount = page.getByRole("button", { name: "Appliquer", exact: true });
  // The server HTML renders an empty field before React hydrates it.
  // Wait for its controlled value to make the action available.
  await expect(async () => {
    await discountField.fill("");
    await discountField.pressSequentially("10");
    await expect(applyDiscount).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const discountSave = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/pricing?mode=facture-directe"),
  );
  await applyDiscount.click();
  expect((await discountSave).status()).toBe(200);
  await expect(page.getByText(/−8,00/).first()).toBeVisible();
  const quotesBeforeInvoice = await (await page.request.get("/api/desktop/quotes")).json();
  expect(quotesBeforeInvoice.payload.quotes).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ id: directEditorId })]),
  );
  await page.reload();
  await expect(info).toContainText("45 jours fin de mois");
  await page.getByRole("button", { name: "Envoyer la facture", exact: true }).click();
  await expect(page).toHaveURL(/\/facturation\/directe\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("button", { name: "Valider en interne et verrouiller" }),
  ).toBeEnabled();
  const directBilling = await (await page.request.get("/api/desktop/billing")).json();
  expect(
    directBilling.payload.drafts.find(
      (draft: { chantierId: string }) => draft.chantierId === directChantierId,
    ),
  ).toMatchObject({
    commercialCaseId: null,
    clientId: client.focusClientId,
    amountHtCents: 7200,
    directEditorPaymentTerms: "45 jours fin de mois",
    directEditorDiscountCents: 800,
    documentLines: [
      expect.objectContaining({
        description: "Intervention",
        unitPriceCents: 7200,
      }),
    ],
  });
  expect(directBilling.issuedInvoices).toHaveLength(0);
  expect(directBilling.payload.drafts[0].documentLines[0]).not.toHaveProperty("workElements");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Valider en interne et verrouiller" }).click();
  await expect(page.getByText("VALIDÉ EN INTERNE · NON ÉMIS")).toBeVisible();
  const affair = await post("/api/desktop/commercial", {
    action: "create",
    name: "Affaire audit",
    existingClientId: client.focusClientId,
    reviewDate: "2026-01-01",
  });
  await page.goto(`/devis/nouveau?affaire=${affair.focusCaseId}`);
  await page.getByLabel("Objet", { exact: true }).fill("Devis navigateur audit");
  await page.getByLabel("Date prévue d’envoi", { exact: true }).fill("2026-12-01");
  await page.getByRole("button", { name: "Créer et ouvrir Base V1" }).click();
  await expect(page).toHaveURL(/\/devis\/[0-9a-f-]{36}$/);
  await expect(page.locator("body")).not.toContainText("Une erreur est survenue");
  await expect(page.locator("body")).toContainText("Devis navigateur audit");
  const quoteInfo = page.getByRole("region", { name: "Informations générales du devis" });
  await expect(quoteInfo.getByText("30 jours", { exact: true })).toBeVisible();
  await quoteInfo.getByRole("button", { name: "Modifier", exact: true }).click();
  await quoteInfo.getByLabel("Conditions de règlement").selectOption("60 jours date de facture");
  await quoteInfo.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(quoteInfo.getByText("60 jours date de facture", { exact: true })).toBeVisible();
  await page.reload();
  await expect(quoteInfo.getByText("60 jours date de facture", { exact: true })).toBeVisible();
  const quoteId = page.url().split("/").at(-1);
  const readQuote = async () => {
    const data = await (await page.request.get("/api/desktop/quotes")).json();
    return data.payload.quotes.find((quote: { id: string }) => quote.id === quoteId);
  };
  const seedOuvrage = async (
    description: string,
    component: { description: string; quantityInput: string },
  ) => {
    const quote = await readQuote();
    const response = await page.request.post("/api/desktop/quotes", {
      headers: { "If-Match": `"${quote.updatedAt}"` },
      data: {
        action: "upsertOuvrage",
        quoteId,
        description,
        quantityInput: "1",
        components: [{ ...component, unit: "m", costPriceCents: 320, unitPriceCents: 550 }],
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  await seedOuvrage("Meuble source", { description: "Tasseau chêne", quantityInput: "2*3" });
  await seedOuvrage("Meuble destination", { description: "Panneau", quantityInput: "1" });
  await page.reload();
  await page.getByRole("button", { name: "Copier l’élément Tasseau chêne" }).click();
  await expect(page.getByText(/Élément copié/)).toBeVisible();
  await page.getByRole("button", { name: "Modifier Meuble destination" }).click();
  await ouvrage.getByRole("button", { name: "Coller l’élément Tasseau chêne" }).click();
  await expect(ouvrage.getByLabel("Désignation composant 1")).toHaveValue("Panneau");
  await expect(ouvrage.getByLabel("Désignation composant 2")).toHaveValue("Tasseau chêne");
  await expect(ouvrage.getByLabel("Quantité composant 2")).toHaveValue(/2.*3/);
  await expect(ouvrage.getByLabel("Unité composant 2")).toHaveValue("m");
  await expect(ouvrage.getByLabel("Coût composant 2")).toHaveValue("3,20");
  await expect(ouvrage.getByLabel("Prix vente composant 2")).toHaveValue("5,50");
  await ouvrage.getByLabel("Quantité composant 2").fill("4*3");
  await ouvrage.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(ouvrage).toHaveCount(0);
  await expect(page.getByText("Tasseau chêne", { exact: true })).toHaveCount(2);
  await page.reload();
  await expect(page.getByText("Tasseau chêne", { exact: true })).toHaveCount(2);
  const savedQuote = await readQuote();
  const source = savedQuote.model.items.find(
    (item: { description?: string }) => item.description === "Meuble source",
  );
  const destination = savedQuote.model.items.find(
    (item: { description?: string }) => item.description === "Meuble destination",
  );
  expect(source.components).toHaveLength(1);
  expect(source.components[0]).toMatchObject({ quantity: 6 });
  expect(destination.components).toHaveLength(2);
  expect(destination.components[1]).toMatchObject({
    description: "Tasseau chêne",
    quantity: 12,
    unit: "m",
    costPriceCents: 320,
    unitPriceCents: 550,
  });
  expect(destination.components[1].id).not.toBe(source.components[0].id);
  const commercial = await (await page.request.get("/api/desktop/commercial")).json();
  const current = commercial.payload.cases.find(
    (item: { id: string }) => item.id === affair.focusCaseId,
  );
  await post("/api/desktop/commercial", {
    action: "setStatus",
    caseId: current.id,
    status: "CONFIRMED",
    plannedInstallDate: "2026-12-01",
    confirmWithoutQuote: true,
    expectedUpdatedAt: current.updatedAt,
  });
  const launch = { commercialCaseId: current.id, be: 0, workshop: 0, install: 0 };
  const first = await post("/api/desktop/chantiers/launch", launch);
  const repeated = await post("/api/desktop/chantiers/launch", launch);
  expect(repeated.focusChantierId).toBe(first.focusChantierId);
  await page.goto(`/chantiers/${first.focusChantierId}`);
  await expect(page.locator("body")).toContainText("Affaire audit");
  const individual = await post("/api/desktop/clients", {
    action: "create",
    type: "PARTICULIER",
    firstName: "Camille",
    lastName: "Test Destinataire",
    addressLine1: "2 rue du Destinataire",
    postalCode: "42000",
    city: "Saint-Étienne",
    email: "particulier@example.test",
    paymentTerms: "À réception de facture",
  });
  const newCompany = await post("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Société destinataire",
    addressLine1: "3 rue du Destinataire",
    postalCode: "75001",
    city: "Paris",
    siret: "98765432109876",
    email: "societe@example.test",
    paymentTerms: "15 jours date de facture",
  });
  for (const [target, search, paymentTerms] of [
    [individual, "Camille", "À réception de facture"],
    [newCompany, "Société destinataire", "15 jours date de facture"],
  ] as const) {
    await page.goto(`/chantiers/${first.focusChantierId}`);
    await page.getByRole("button", { name: /^Devis/ }).click();
    await page.getByRole("link", { name: /Ouvrir le devis : Devis navigateur audit/ }).click();
    await expect(page).toHaveURL(`/devis/${quoteId}`);
    await page.getByRole("button", { name: "Dupliquer", exact: true }).click();
    const picker = page.getByRole("form", { name: "Dupliquer le devis" });
    await expect(picker.getByLabel("Client du nouveau devis")).toHaveValue(client.focusClientId);
    await picker.getByLabel("Rechercher un client").fill(search);
    await picker.getByLabel("Client du nouveau devis").selectOption(target.focusClientId);
    await expect(picker.getByText(/Une nouvelle affaire sera créée/)).toBeVisible();
    const request = page.waitForRequest(
      (req) => req.url().endsWith(`/quotes/${quoteId}/lifecycle`) && req.method() === "POST",
    );
    await picker.getByRole("button", { name: "Créer le brouillon" }).click();
    await expect(page).not.toHaveURL(`/devis/${quoteId}`);
    await expect(quoteInfo.getByText(paymentTerms, { exact: true })).toBeVisible();
    await expect(quoteInfo.getByText(new RegExp(search))).toBeVisible();
    const copiedQuoteId = page.url().split("/").at(-1);
    const snapshots = await (await page.request.get("/api/desktop/quotes")).json();
    const copy = snapshots.payload.quotes.find((item: { id: string }) => item.id === copiedQuoteId);
    expect(copy).toMatchObject({
      status: "DRAFT",
      finalPdf: null,
      sentAt: null,
      model: { clientId: target.focusClientId, paymentTerms, items: savedQuote.model.items },
    });
    expect(copy.commercialCaseId).not.toBe(current.id);
    expect(await readQuote()).toEqual(savedQuote);
    const duplicateRequest = await request;
    const retry = await page.request.post(duplicateRequest.url(), {
      headers: { "If-Match": duplicateRequest.headers()["if-match"] },
      data: duplicateRequest.postDataJSON(),
    });
    expect(retry.ok(), await retry.text()).toBeTruthy();
    expect((await retry.json()).focusQuoteId).toBe(copiedQuoteId);
    const after = await (await page.request.get("/api/desktop/commercial")).json();
    const targetAffair = after.payload.cases.find(
      (item: { id: string }) => item.id === copy.commercialCaseId,
    );
    expect(targetAffair).toMatchObject({
      clientId: target.focusClientId,
      contactEmail: null,
      contactName: null,
      status: "CHIFFRAGE",
      retainedQuoteIds: [],
      siteAddressOverride: { addressLine1: "1 rue du Test" },
    });
    expect(
      after.payload.cases.find((item: { id: string }) => item.id === current.id),
    ).toMatchObject({ status: "CONFIRMED", clientId: client.focusClientId });
  }
  // A chantier from an affaire without a retained quote opens the same editor.
  // The full preparation, money and approval path was exercised above.
  await page.goto("/facturation");
  await page.getByRole("button", { name: /Créer une facture/ }).click();
  await page.getByLabel("Choisir un chantier à facturer").selectOption(first.focusChantierId);
  await expect(page.getByText("Enregistrer le marché simplifié")).toHaveCount(0);
  await page.getByRole("button", { name: "Créer une facture directe", exact: true }).click();
  await expect(page).toHaveURL(/\/facturation\/directe\/[0-9a-f-]{36}$/);
  const linkedInfo = page.getByRole("region", { name: "Informations générales de la facture" });
  await expect(linkedInfo).toContainText("Affaire audit");
  await expect(linkedInfo).toContainText("Client audit");
  const billing = await (await page.request.get("/api/desktop/billing")).json();
  expect(billing.payload.manualMarkets ?? []).toHaveLength(0);
  expect(billing.issuedInvoices).toHaveLength(0);
  const users = await (await page.request.get("/api/admin/users")).json();
  const userId = users.users.find(
    (user: { username: string }) => user.username === "audit-admin",
  ).id;
  const hours = {
    action: "saveActualHoursRow",
    chantierId: first.focusChantierId,
    userId,
    week: "2025-W01",
    be: 2,
    workshop: 3,
    install: 4,
    expectedRevision: 0,
  };
  const saved = await post("/api/desktop/planning/actual-hours", hours);
  expect(saved.editHistory.at(-1).after.be).toBe(2);
  const stale = await page.request.post("/api/desktop/planning/actual-hours", {
    data: { ...hours, be: 99 },
  });
  expect(stale.status()).toBe(409);
  const payroll = {
    action: "saveMonthlyLaborCost",
    month: "2025-01",
    personId: userId,
    employerCostCents: 300000,
    workedHours: 150,
    expectedRevision: 0,
  };
  await post("/api/desktop/payroll/monthly-labor-costs", payroll);
  expect(
    (
      await page.request.post("/api/desktop/payroll/monthly-labor-costs", { data: payroll })
    ).status(),
  ).toBe(409);
  await page.goto("/capture");
  await page.getByPlaceholder(/Ex\. chantier/).fill("Capture audit navigateur");
  const outgoing = page.waitForRequest(
    (req) => req.url().endsWith("/api/mobile/entries/capture") && req.method() === "POST",
  );
  await page.getByRole("button", { name: "Envoyer l’entrée" }).click();
  const sent = await outgoing;
  await expect(page.getByText("Entrée envoyée.", { exact: true })).toBeVisible();
  const retry = await page.request.post("/api/mobile/entries/capture", {
    data: sent.postDataJSON(),
  });
  expect(retry.ok()).toBeTruthy();
  const result = await retry.json();
  expect(
    result.payload.entries.filter(
      (entry: { rawText: string }) => entry.rawText === "Capture audit navigateur",
    ),
  ).toHaveLength(1);
  const wrongOwner = await page.request.post("/api/mobile/entries/capture", {
    data: { ...sent.postDataJSON(), ownerUserId: "11111111-1111-4111-8111-111111111111" },
  });
  expect(wrongOwner.status()).toBe(403);
  await page.request.post("/api/auth/logout");
  await page.goto("/heures");
  await expect(page).toHaveURL(/login/);
});
