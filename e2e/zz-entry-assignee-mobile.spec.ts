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
  await expect(select).toHaveValue("user:Audit Admin");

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
  await reassign.selectOption({ label: "Autre nom…" });
  await page
    .getByRole("textbox", { name: "Nom du responsable", exact: true })
    .fill("Responsable de test");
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
});
