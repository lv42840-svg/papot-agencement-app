import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("une seule pièce suit la tâche dans les Documents du chantier lié", async ({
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
    type: "PARTICULIER",
    firstName: "Projet",
    lastName: "Pièces jointes",
  });
  const createChantier = (name: string) =>
    post("/api/desktop/chantiers/direct", {
      requestId: randomUUID(),
      name,
      clientId: client.focusClientId,
    });
  const first = await createChantier("Pièces d’origine");
  const second = await createChantier("Pièces de destination");
  const base = "/api/desktop/entries";
  const label = "Contrôler le seuil";
  const { focusEntryId: entryId } = await post(base, {
    action: "create",
    rawText: label,
    priority: "NORMAL",
    tagIds: [],
  });
  await post(base, {
    action: "qualifyAssign",
    entryId,
    description: label,
    nextAction: label,
    assigneeName: "Audit Admin",
    dueDate: "2026-12-21",
    tagIds: [],
  });

  const filename = "État avant pose.txt";
  const content = Buffer.from("Constat de pose");
  await page.goto(`/tasks?focus=${entryId}`);
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: filename,
    mimeType: "text/plain",
    buffer: content,
  });
  await page.getByRole("button", { name: "Envoyer 1 pièce" }).click();
  const taskRow = page.locator(".taskAttachmentRow").filter({ hasText: filename });
  await expect(taskRow).toBeVisible();
  const originalHref = await taskRow
    .getByRole("link", { name: "Télécharger" })
    .getAttribute("href");
  expect(originalHref).toMatch(new RegExp(`/entries/${entryId}/attachments/`));

  const openDocuments = async (chantierId: string) => {
    await page.goto(`/chantiers/${chantierId}`);
    const tab = page.getByRole("button", { name: /^Documents\b/ });
    await tab.click();
    return page.getByRole("region", { name: "Pièces jointes des tâches" });
  };
  const linkTask = (chantierId: string | null) =>
    post(base, {
      action: "updateLink",
      entryId,
      clientId: null,
      commercialCaseId: null,
      chantierId,
    });
  const emptyLabel = "Aucune pièce jointe dans les tâches rattachées.";

  let docs = await openDocuments(first.chantierId);
  await expect(docs.getByText(emptyLabel)).toBeVisible();
  await linkTask(first.chantierId);
  await page.getByRole("button", { name: "Actualiser", exact: true }).click();
  docs = page.getByRole("region", { name: "Pièces jointes des tâches" });
  await expect(docs.getByText(filename, { exact: true })).toHaveCount(1);
  await expect(docs.getByRole("link", { name: `Tâche : ${label}` })).toHaveAttribute(
    "href",
    `/entrees?entree=${entryId}`,
  );
  await expect(docs.getByRole("link", { name: "Télécharger" })).toHaveAttribute(
    "href",
    originalHref!,
  );
  const download = await page.request.get(originalHref!);
  expect(download.ok()).toBeTruthy();
  expect(await download.body()).toEqual(content);

  const listingPath = `/api/desktop/chantiers/${first.chantierId}/entries?view=documents`;
  const list = await page.request.get(listingPath);
  expect(list.headers()["cache-control"]).toContain("no-store");
  expect(await list.json()).not.toHaveProperty("documents.0.storagePath");
  expect((await request.get(listingPath)).status()).toBe(401);

  const originalRoute = await page.request.get(listingPath.split("?")[0]);
  expect(await originalRoute.json()).toMatchObject({ entries: [{ id: entryId, label }] });

  await linkTask(second.chantierId);
  docs = await openDocuments(first.chantierId);
  await expect(docs.getByText(emptyLabel)).toBeVisible();
  docs = await openDocuments(second.chantierId);
  await expect(docs.getByText(filename, { exact: true })).toHaveCount(1);
  await expect(docs.getByRole("link", { name: "Télécharger" })).toHaveAttribute(
    "href",
    originalHref!,
  );

  await linkTask(null);
  docs = await openDocuments(second.chantierId);
  await expect(docs.getByText(emptyLabel)).toBeVisible();
  await page.goto(`/tasks?focus=${entryId}`);
  await expect(taskRow).toBeVisible();
});
