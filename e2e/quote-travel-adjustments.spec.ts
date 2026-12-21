import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { NativeQuoteRecord, NativeQuotesPayload } from "../src/lib/quotes/store";

test("la ventilation du trajet est comptée une seule fois dans les lignes du devis", async ({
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
  const origin = new URL(page.url()).origin;
  const login = await page.request.post("/api/auth/login", {
    maxRetries: 1,
    data: { username: "audit-admin", password: "Isolated-test-password-2026" },
  });
  expect(login.ok(), await login.text()).toBeTruthy();

  const post = async (
    path: string,
    data: unknown,
    quote?: NativeQuoteRecord,
  ): Promise<{
    payload: NativeQuotesPayload;
    focusQuoteId: string;
    focusClientId: string;
    focusCaseId: string;
  }> => {
    const response = await page.request.post(path, {
      data,
      headers: quote ? { origin, "If-Match": `"${quote.updatedAt}"` } : { origin },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const client = await post("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Client ventilation trajet",
    addressLine1: "1 rue du Test",
    postalCode: "42000",
    city: "Saint-Étienne",
    paymentTerms: "30 jours",
  });
  const affair = await post("/api/desktop/commercial", {
    action: "create",
    name: "Affaire ventilation trajet",
    existingClientId: client.focusClientId,
    reviewDate: "2026-01-01",
  });
  const draft = await post("/api/desktop/quotes", {
    action: "createDraft",
    commercialCaseId: affair.focusCaseId,
    subject: "Ventilation trajet devis",
    issueDate: "2026-12-01",
    quoteOwnerName: "Audit Admin",
    quoteDueDate: "2026-12-22",
    paymentTerms: "30 jours",
  });
  const quoteId = draft.focusQuoteId;
  const getQuote = (payload: NativeQuotesPayload) => {
    const record = payload.quotes.find((quote) => quote.id === quoteId);
    if (!record) throw new Error("Devis de test introuvable");
    return record;
  };
  let quote = getQuote(draft.payload);
  for (const [description, quantityInput, forcedUnitPriceCents] of [
    ["Bloc simple trajet", "1", 64400],
    ["Bloc double trajet", "2", 10000],
    ["Bloc option trajet", "0,25", 120001],
  ] as const) {
    const saved = await post(
      "/api/desktop/quotes",
      {
        action: "upsertOuvrage",
        quoteId,
        description,
        quantityInput,
        forcedUnitPriceCents,
        components: [
          {
            description: "Heure pose",
            quantityInput: "1",
            unit: "h",
            costPriceCents: 3800,
            unitPriceCents: 6700,
            activity: "POSE",
          },
        ],
      },
      quote,
    );
    quote = getQuote(saved.payload);
  }
  const optionItem = quote.model.items.find(
    (item) => item.kind === "LINE" && item.description === "Bloc option trajet",
  );
  expect(optionItem).toBeDefined();
  const option = await post(
    "/api/desktop/quotes/pricing",
    {
      action: "upsertOption",
      quoteId,
      option: {
        id: randomUUID(),
        targetItemId: optionItem?.id,
        targetKind: "LINE",
        label: "Option non retenue",
        status: "PENDING",
      },
    },
    quote,
  );
  quote = getQuote(option.payload);
  await post(
    "/api/desktop/quotes/pricing",
    {
      action: "upsertAdjustment",
      quoteId,
      adjustment: {
        id: randomUUID(),
        kind: "POSE_HOURS",
        label: "Trajet test",
        active: true,
        applyToOptions: false,
        marginTreatment: "PASS_THROUGH",
        hours: 4,
        hourlyCostCents: 3800,
      },
    },
    quote,
  );

  await page.goto(`/devis/${quoteId}`);
  const row = (description: string) =>
    page.locator(".quoteLineRow").filter({ hasText: description });
  await expect(row("Bloc simple trajet").locator(".quotePriceCell")).toContainText("694,67");
  await expect(row("Bloc simple trajet").locator(".quoteLineTotal")).toHaveText(/694,67/);
  await expect(row("Bloc simple trajet").locator(".quoteLineTotalCell")).toContainText("50,67");

  // Un centime de ventilation n'est pas perdu malgré le PU arrondi à l'écran.
  await expect(row("Bloc double trajet").locator(".quotePriceCell")).toContainText("150,67");
  await expect(row("Bloc double trajet").locator(".quoteLineTotal")).toHaveText(/301,33/);
  await expect(row("Bloc double trajet").locator(".quoteLineTotalCell")).toContainText("101,33");
  await expect(row("Bloc option trajet").locator(".quotePriceCell")).toContainText(/1\s200,01/);
  await expect(row("Bloc option trajet").locator(".quoteLineTotal")).toHaveText(/300,00/);
  await expect(row("Bloc option trajet").locator(".quoteLineTotalCell")).not.toContainText(
    "ajustements",
  );
  const summary = page.getByLabel("Synthèse économique du devis");
  await expect(summary).toContainText("996,00");
  await expect(summary).toContainText("300,00");

  await page.getByRole("button", { name: "Modifier Bloc simple trajet", exact: true }).click();
  await expect(page.getByLabel("Prix unitaire HT ouvrage")).toHaveValue("644,00");
});
