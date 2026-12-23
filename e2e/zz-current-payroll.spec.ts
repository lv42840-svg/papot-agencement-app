import { expect, test } from "@playwright/test";
import { parisCurrentMonth } from "../src/lib/payroll/monthly-labor-costs";

test("la paie du mois en cours est saisissable et conservée après rechargement", async ({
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
  await page.goto("/heures");
  await page.getByRole("button", { name: "Coûts mensuels", exact: true }).click();
  const month = parisCurrentMonth();
  const selectMonth = async () => {
    const field = page.getByLabel("Mois des coûts salariaux");
    await expect(field).toBeEnabled();
    await field.fill(month);
    await expect(field).toHaveValue(month);
    await expect(field).toBeEnabled();
  };
  await selectMonth();

  const row = page.getByRole("row", { name: /Audit Admin/ });
  await row.getByRole("combobox").selectOption("SALARY");
  await row.getByLabel("Coût mensuel Audit Admin").fill("2500");
  await row.getByLabel("Heures travaillées Audit Admin").fill("100");
  await row.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Coût mensuel enregistré");
  await expect(row.getByText("25,00", { exact: false })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Coûts mensuels", exact: true }).click();
  await selectMonth();
  await expect(row).toContainText("Enregistré pour ce mois");
  await expect(row.getByLabel("Coût mensuel Audit Admin")).toHaveValue("2500,00");
  await expect(row.getByLabel("Heures travaillées Audit Admin")).toHaveValue("100");
});
