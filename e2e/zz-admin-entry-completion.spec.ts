import { expect, test } from "@playwright/test";

test("un admin peut classer une action affectée à quelqu’un d’autre depuis Entrées", async ({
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
  const member = await page.request.post("/api/admin/users", {
    data: {
      action: "create",
      username: "audit-entry-other",
      displayName: "Autre responsable",
      email: "audit-entry-other@example.test",
    },
  });
  expect(member.ok()).toBe(true);
  const { users } = await member.json();
  const userId = users.find(
    (user: { username: string }) => user.username === "audit-entry-other",
  ).id;
  const grant = await page.request.post("/api/admin/users", {
    data: {
      action: "replacePermissions",
      userId,
      modules: [{ moduleKey: "capture", accessLevel: "WRITE" }],
      specialPermissions: [],
    },
  });
  expect(grant.ok()).toBe(true);
  const title = "Revoir le dossier de classement";
  const api = "/api/desktop/entries";
  const created = await page.request.post(api, {
    data: { action: "create", rawText: title, priority: "NORMAL", tagIds: [] },
  });
  expect(created.ok()).toBe(true);
  const { focusEntryId: entryId } = await created.json();
  const assignment = await page.request.post(api, {
    data: {
      action: "qualifyAssign",
      entryId,
      description: title,
      nextAction: title,
      assigneeName: "Autre responsable",
      dueDate: "2026-12-29",
      tagIds: [],
    },
  });
  expect(assignment.ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/entrees");
  await page.getByRole("button", { name: /^Affectées/ }).click();
  await page.getByRole("button", { name: new RegExp(title) }).click();
  await page.getByText("Classer l’entrée", { exact: true }).click();
  await page.getByRole("button", { name: "Confirmer le classement" }).click();
  await expect(page.getByText("Entrée classée dans Terminées.", { exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /^Terminées/ }).click();
  await expect(page.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  const { payload } = await (await page.request.get(api)).json();
  const saved = payload.entries.find((entry: { id: string }) => entry.id === entryId);
  expect(saved).toMatchObject({ status: "DONE", assigneeName: "Autre responsable" });
  expect(saved.history.at(-1)).toMatchObject({ type: "COMPLETED", actorName: "Audit Admin" });
});
