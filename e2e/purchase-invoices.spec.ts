import { expect, test } from "@playwright/test";
import type { PurchaseInvoiceWorkspaceData } from "../src/lib/pennylane/purchase-invoice-store";

test("reprend le total HT en frais généraux et retrouve les chantiers par référence, nom ou client", async ({
  page,
  request,
}) => {
  const account = { username: "audit-admin", password: "Isolated-test-password-2026" };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      ...account,
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);

  const date = "2026-12-07";
  const orders: PurchaseInvoiceWorkspaceData["orders"] = [];
  for (const description of [
    "Encore ouvert",
    "Déjà soldé",
    "Déjà lié à cette facture",
    "Facturé intégralement",
  ]) {
    const response = await page.request.post("/api/desktop/purchases", {
      data: {
        action: "CREATE",
        requestId: crypto.randomUUID(),
        order: {
          mode: "QUICK",
          allocations: [
            { chantierId: null, destinationType: "GENERAL_EXPENSES", amountHtCents: 5000 },
          ],
          supplierName: "Fournisseur test",
          description,
        },
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    orders.push(
      (await response.json()).payload.orders.find(
        (order: { description: string }) => order.description === description,
      ),
    );
  }
  const [openOrder, settledOrder, linkedOrder, fullyBilled] = orders;
  const balances = Object.fromEntries(
    orders.map((order) => [
      order.id,
      {
        billedHtCents: order.id === openOrder.id ? 0 : 5000,
        remainingHtCents: order.id === openOrder.id ? 5000 : 0,
        settled: order.id === settledOrder.id || order.id === linkedOrder.id,
        invoiceCount: order.id === openOrder.id ? 0 : 1,
      },
    ]),
  );
  const data: PurchaseInvoiceWorkspaceData & { canWrite: boolean } = {
    invoices: [
      {
        id: "1000",
        supplierId: "10",
        supplierName: "Fournisseur test",
        invoiceNumber: "FG-001",
        invoiceDate: date,
        amountHtCents: 12500,
        accountingStatus: "VALIDATED",
        hasPdf: false,
        sourceRevision: "test",
        availableInPennylane: true,
        workflow: "DRAFT",
        duplicateIds: [],
        proposedOrders: orders.map((order) => ({
          id: order.id,
          reference: order.reference,
          amountHtCents: order.amountHtCents,
          chantierName: order.chantierName,
          clientName: "",
          createdAt: order.createdAt,
        })),
        state: {
          invoiceId: "1000",
          version: 1,
          updatedAt: date,
          approved: null,
          history: [],
          ignoreReason: null,
          draft: {
            mode: "GLOBAL",
            rows: [
              {
                id: "391500ff-67c4-4000-8000-000000000001",
                sourceLineId: null,
                destination: { kind: "GENERAL_EXPENSES", chantierId: null },
                amountHtCents: 500,
              },
            ],
            charges: [
              {
                id: "391500ff-67c4-4000-8000-000000000002",
                label: "Livraison",
                amountHtCents: 2500,
                destinationKeys: [],
              },
            ],
            orderLinks: [{ orderId: linkedOrder.id, appliedHtCents: 5000, settle: true }],
            note: "",
          },
        },
      },
    ],
    validatedInvoices: [],
    ignoredInvoices: [],
    ignoredTruncated: false,
    suppliers: [],
    chantiers: [
      {
        id: "391500ff-67c4-4000-8000-000000000003",
        name: "Bibliothèque",
        reference: "CHANT-801",
        clientName: "Établissements Boréal",
        status: "ACTIVE",
      },
      {
        id: "391500ff-67c4-4000-8000-000000000004",
        name: "Boutique République",
        reference: "CHANT-802",
        clientName: "Maison Cèdre",
        status: "CLOSED",
      },
    ],
    orders,
    orderBalances: balances,
    lastImportedAt: date,
    truncated: false,
    validatedTruncated: false,
    importEnabled: false,
    fgSupplierCount: 0,
    canWrite: true,
  };
  await page.route("**/api/desktop/purchase-invoices", async (route) => {
    expect(route.request().method()).toBe("GET");
    await route.fulfill({ json: data });
  });
  await page.goto("/achats/factures");
  await expect(page.getByText(openOrder.reference, { exact: false })).toBeVisible();
  await expect(page.getByText(settledOrder.reference, { exact: false })).toHaveCount(0);
  await expect(page.getByText(fullyBilled.reference, { exact: false })).toHaveCount(0);
  await expect(page.getByText(linkedOrder.reference, { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dissocier ce BC" })).toBeVisible();

  const openCard = page
    .locator("div")
    .filter({
      has: page.getByText(openOrder.reference, { exact: false }),
      hasNot: page.getByText(linkedOrder.reference, { exact: false }),
    })
    .filter({ has: page.getByRole("textbox", { name: "N° fournisseur", exact: true }) })
    .last();
  await openCard.getByRole("textbox", { name: "N° fournisseur", exact: true }).fill("FOU-2026-014");
  await openCard.getByRole("button", { name: "Enregistrer le n° fournisseur" }).click();
  await expect(
    page.getByText("Numéro fournisseur enregistré sur le bon de commande."),
  ).toBeVisible();
  const persistedOrder = (
    await (await page.request.get("/api/desktop/purchases")).json()
  ).payload.orders.find((order: { id: string }) => order.id === openOrder.id);
  expect(persistedOrder).toMatchObject({
    supplierReference: "FOU-2026-014",
    amountHtCents: openOrder.amountHtCents,
    reference: openOrder.reference,
  });
  const orderSearch = page.getByRole("textbox", { name: /Filtrer les bons de commande/ });
  await orderSearch.fill("FOU-2026-014");
  await expect(page.getByText(openOrder.reference, { exact: false })).toBeVisible();
  await orderSearch.clear();

  const amount = page.getByRole("textbox", { name: "Montant achats HT (€)", exact: true });
  await expect(amount).toHaveValue("5");
  const fillTotal = page.getByRole("button", { name: "Reprendre le total HT de la facture" });
  await fillTotal.click();
  await expect(amount).toHaveValue("100");
  await expect(
    page.getByRole("textbox", { name: "Montant HT des frais ou remises (€)" }),
  ).toHaveValue("25");
  await expect(page.getByText(/^Reste : 0,00/)).toBeVisible();

  await page.getByRole("button", { name: "Destination : Frais généraux", exact: true }).click();
  const search = page.getByRole("searchbox", {
    name: "Rechercher par chantier, référence ou client",
  });
  const firstSite = page.getByRole("checkbox", { name: /CHANT-801/ });
  const secondSite = page.getByRole("checkbox", { name: /CHANT-802/ });

  await search.fill("bibliotheque");
  await expect(firstSite).toBeVisible();
  await expect(secondSite).toHaveCount(0);
  await search.fill("cedre");
  await expect(secondSite).toBeVisible();
  await expect(firstSite).toHaveCount(0);
  await search.fill("chant-801");
  await firstSite.click();
  await expect(page.getByRole("button", { name: /Destination : CHANT-801/ })).toBeVisible();
  await expect(amount).toHaveValue("100");

  await page.getByRole("button", { name: "+ Ajouter un chantier / SAV / frais généraux" }).click();
  await search.fill("republique");
  await secondSite.check();
  await search.fill("frais generaux");
  await page.getByRole("checkbox", { name: "Frais généraux", exact: true }).check();
  await page.getByRole("button", { name: /Ajouter 2 destination/ }).click();
  await expect(page.getByRole("button", { name: /Destination : CHANT-802/ })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Destination : Frais généraux", exact: true }),
  ).toBeVisible();
  await expect(fillTotal).toHaveCount(0);
});
