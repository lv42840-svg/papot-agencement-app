import { devices, expect, test } from "@playwright/test";

test.use({
  ...devices["iPhone 13"],
  defaultBrowserType: "chromium",
});

test("choix du responsable et réaffectation sur Entrées au format iPhone", async ({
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
      username: "audit-entry-mobile",
      displayName: "Responsable de test",
      email: "audit-entry-mobile@example.test",
    },
  });
  expect(member.ok()).toBe(true);
  const { users } = await member.json();
  const userId = users.find(
    (user: { username: string }) => user.username === "audit-entry-mobile",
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
  const title = "Tester le choix du responsable";
  const api = "/api/desktop/entries";
  const created = await page.request.post(api, {
    data: { action: "create", rawText: title, priority: "NORMAL", tagIds: [] },
  });
  expect(created.ok()).toBe(true);
  const { focusEntryId: entryId } = await created.json();
  await page.goto(`/entrees?entree=${entryId}`);
  const select = page.getByRole("combobox", { name: "Responsable", exact: true });
  await expect(select).toBeVisible();
  expect(await select.evaluate((element) => element.tagName)).toBe("SELECT");
  await select.selectOption({ label: "Audit Admin" });
  await expect(select).toHaveValue("Audit Admin");

  const assignment = await page.request.post(api, {
    data: {
      action: "qualifyAssign",
      entryId,
      description: title,
      nextAction: title,
      assigneeName: "Audit Admin",
      dueDate: "2026-12-29",
      tagIds: [],
    },
  });
  expect(assignment.ok()).toBe(true);
  await page.reload();
  const reassign = page.getByRole("combobox", { name: "Nouveau responsable", exact: true });
  await expect(reassign).toBeVisible();
  expect(await reassign.evaluate((element) => element.tagName)).toBe("SELECT");
  await expect(reassign.getByRole("option", { name: "Autre nom…" })).toHaveCount(0);
  await reassign.selectOption({ label: "Responsable de test" });
  const invalid = await page.request.post(api, {
    data: { action: "reassign", entryId, assigneeName: "Mots au hasard", reason: "Test" },
  });
  expect(invalid.status()).toBe(400);
  expect(await invalid.json()).toMatchObject({ error: "ENTRY_ASSIGNEE_UNKNOWN" });
  await page
    .getByRole("textbox", { name: "Motif obligatoire", exact: true })
    .last()
    .fill("Reprise du suivi");
  await page.getByRole("button", { name: "Réaffecter", exact: true }).tap();
  await expect(
    page.getByText("Action réaffectée. L'échéance est restée inchangée.", { exact: true }),
  ).toBeVisible();
  const { payload } = await (await page.request.get(api)).json();
  expect(payload.entries.find((entry: { id: string }) => entry.id === entryId)).toMatchObject({
    status: "ASSIGNED",
    assigneeName: "Responsable de test",
    dueDate: "2026-12-29",
  });

  const recovery = {
    action: "adminReassignOrphan",
    entryId,
    previousAssigneeName: "Responsable de test",
    assigneeName: "Audit Admin",
    reason: "Corriger le nom sans compte",
  };
  expect((await page.request.post(api, { data: recovery })).status()).toBe(409);
  expect(
    (
      await page.request.post("/api/admin/users", {
        data: {
          action: "updateProfile",
          userId,
          username: "audit-entry-mobile",
          displayName: "Responsable renommé",
          email: "audit-entry-mobile@example.test",
        },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await page.getByText("Corriger le responsable", { exact: true }).tap();
  await page
    .getByRole("combobox", { name: "Responsable de remplacement" })
    .selectOption("Audit Admin");
  await page.getByRole("textbox", { name: "Motif de la correction" }).fill(recovery.reason);
  await page.getByRole("button", { name: "Confirmer la correction" }).tap();
  await expect(
    page.getByText("Responsable corrigé. L’entrée reste ouverte et l’échéance est inchangée."),
  ).toBeVisible();
  await page.reload();
  const recovered = await (await page.request.get(api)).json();
  expect(
    recovered.payload.entries.find((entry: { id: string }) => entry.id === entryId),
  ).toMatchObject({
    status: "ASSIGNED",
    assigneeName: "Audit Admin",
    dueDate: "2026-12-29",
  });
  expect(recovered.recoverableEntryIds).not.toContain(entryId);
});
