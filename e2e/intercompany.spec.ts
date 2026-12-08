import { expect, test } from "@playwright/test";

const bridgeHeaders = {
  Authorization: "Bearer isolated-e2e-intercompany-bridge-token-only",
  "X-Papot-Intercompany-Hours": "1",
};
const bridge = "/api/internal/intercompany";
const app = "/api/desktop/intercompany";

test("Concept et Libéral relisent et rapprochent le même registre", async ({
  page,
  request,
  baseURL,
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
  expect((await request.get(bridge)).status()).toBe(403);
  expect((await request.get(bridge, { headers: { Authorization: "Bearer wrong" } })).status()).toBe(
    403,
  );
  expect((await request.get(app)).status()).toBe(401);

  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  const postLocal = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { headers: { Origin: baseURL! }, data });
    const body = await response.json();
    expect(response.ok(), JSON.stringify(body)).toBe(true);
    return body;
  };
  const client = await postLocal("/api/desktop/clients", {
    action: "create",
    type: "ENTREPRISE",
    companyName: "Test registre libéral",
    addressLine1: "1 rue du Test",
    postalCode: "69000",
    city: "Lyon",
    siret: "12345678901239",
    paymentTerms: "30 jours",
  });
  const liberalProject = await postLocal("/api/desktop/chantiers/direct", {
    requestId: "bc070000-0000-4000-8000-000000000005",
    name: "Chantier de test Libéral",
    clientId: client.focusClientId,
  });
  const conceptProject = {
    id: "bc070000-0000-4000-8000-000000000003",
    label: "Chantier de test Concept",
  };
  const create = {
    action: "CREATE",
    id: "bc070000-0000-4000-8000-000000000001",
    date: "2026-12-07",
    kind: "ADVANCE",
    payer: "CONCEPT",
    amountCents: 50000,
    label: "Avance matériaux",
    reference: "Justificatif interne",
    projectId: conceptProject.id,
  };
  const bridgePost = (command: unknown, project?: typeof conceptProject) =>
    request.post(bridge, {
      headers: bridgeHeaders,
      data: { actorName: "Concept test", command, project },
    });
  expect(
    (
      await bridgePost({ ...create, projectId: liberalProject.chantierId }, conceptProject)
    ).status(),
  ).toBe(400);
  const opened = await bridgePost(create, conceptProject);
  expect(opened.status(), await opened.text()).toBe(200);
  const before = await opened.json();
  expect(before).toMatchObject({ confirmedBalanceCents: 0, pendingBalanceCents: 50000 });
  const advances = before.entries.filter((entry: { id: string }) => entry.id === create.id);
  expect(advances).toHaveLength(1);
  expect(advances[0]).toMatchObject({
    conceptProject,
    createdByEntity: "CONCEPT",
    liberalProject: null,
  });
  expect(
    (
      await bridgePost({
        action: "CONFIRM",
        id: create.id,
        expectedUpdatedAt: advances[0].updatedAt,
      })
    ).status(),
  ).toBe(403);

  const confirmation = {
    action: "CONFIRM",
    id: create.id,
    expectedUpdatedAt: advances[0].updatedAt,
    projectId: liberalProject.chantierId,
  };
  expect(
    (
      await page.request.post(app, {
        headers: { Origin: "https://not-papot.invalid" },
        data: confirmation,
      })
    ).status(),
  ).toBe(403);
  const approved = await postLocal(app, confirmation);
  expect(approved).toMatchObject({
    entity: "LIBERAL",
    confirmedBalanceCents: 50000,
    pendingBalanceCents: 0,
  });
  expect(approved.entries.find((entry: { id: string }) => entry.id === create.id)).toMatchObject({
    conceptProject,
    liberalProject: { id: liberalProject.chantierId },
    status: "CONFIRMED",
  });
  expect(await (await request.get(bridge, { headers: bridgeHeaders })).json()).toMatchObject({
    confirmedBalanceCents: 50000,
    entries: approved.entries,
  });
  expect(
    (await page.request.post(app, { headers: { Origin: baseURL! }, data: confirmation })).status(),
  ).toBe(409);

  const paymentId = "bc070000-0000-4000-8000-000000000002";
  const payment = await postLocal(app, {
    action: "CREATE",
    id: paymentId,
    date: "2026-12-08",
    kind: "SETTLEMENT",
    payer: "LIBERAL",
    amountCents: 20000,
    label: "Règlement partiel",
  });
  expect(payment).toMatchObject({ confirmedBalanceCents: 50000, pendingBalanceCents: -20000 });
  const paymentEntry = payment.entries.find((entry: { id: string }) => entry.id === paymentId);
  const settled = await bridgePost({
    action: "CONFIRM",
    id: paymentId,
    expectedUpdatedAt: paymentEntry.updatedAt,
  });
  expect(settled.status(), await settled.text()).toBe(200);
  expect(await settled.json()).toMatchObject({
    confirmedBalanceCents: 30000,
    pendingBalanceCents: 0,
  });
});
