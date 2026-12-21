import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("Capture signale le mauvais client, puis suit la fiche choisie dans le chantier", async ({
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

  const clients = "/api/desktop/clients";
  const { focusClientId: wrongId } = await post(clients, {
    action: "create",
    type: "AUTRE",
    companyName: "Historique exemple",
  });
  const { focusClientId: rightId } = await post(clients, {
    action: "create",
    type: "AUTRE",
    companyName: "Client rétabli exemple",
  });
  const { chantierId } = await post("/api/desktop/chantiers/direct", {
    clientId: wrongId,
    name: "Chantier test rattachement",
    requestId: randomUUID(),
  });
  // Reproduire une divergence comparable à l'historique : le libellé chantier
  // reste le même alors que le nom de la fiche pointée est différent.
  await post(clients, {
    action: "update",
    clientId: wrongId,
    type: "AUTRE",
    companyName: "Autre société exemple",
  });

  async function checkCapture(client: string) {
    await page.goto("/capture");
    const project = page.getByRole("combobox", { name: "Chantier ou affaire" });
    await project.fill("Chantier test rattachement");
    await page.getByRole("option", { name: /Chantier test rattachement/ }).click();
    await expect(page.getByRole("combobox", { name: "Client", exact: true })).toHaveValue(client);
  }
  await checkCapture("Autre société exemple");
  await expect(page.getByText(/^Client à vérifier : le dossier indique/)).toContainText(
    "Historique exemple",
  );

  await page.goto(`/chantiers/${chantierId}`);
  await expect(page.getByText(/^Client à vérifier : le libellé/)).toContainText(
    "Autre société exemple",
  );
  await page.getByRole("button", { name: "Changer la fiche client" }).click();
  await page.getByRole("combobox", { name: "Nouvelle fiche client" }).fill("Client rétabli");
  await page.getByRole("option", { name: "Client rétabli exemple" }).click();
  await page.getByRole("button", { name: "Confirmer le rattachement" }).click();
  await expect(page.getByText("Fiche client du chantier enregistrée.")).toBeVisible();

  const { payload } = await (await page.request.get("/api/desktop/chantiers")).json();
  const saved = payload.chantiers.find((item: { id: string }) => item.id === chantierId);
  expect(saved).toMatchObject({
    clientId: rightId,
    clientName: "Client rétabli exemple",
    sourceCommercialCaseId: null,
    history: expect.arrayContaining([expect.objectContaining({ type: "DETAILS_UPDATED" })]),
  });
  await checkCapture("Client rétabli exemple");
  await expect(page.getByText(/^Client à vérifier : le dossier indique/)).toHaveCount(0);
});
