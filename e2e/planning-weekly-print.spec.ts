import { test, expect } from "@playwright/test";

test("le Petit planning répète les dates de la semaine dans l’en-tête imprimé", async ({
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
  await page.goto("/planning/2026-W53");
  const heading = page.locator(".weeklyBoardTable thead");
  const dates = heading.locator(".weeklyBoardPrintWeek");
  await expect(dates).toHaveText("S53 · Du 28/12/2026 au 01/01/2027");
  await expect(dates).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(dates).toBeVisible();
  await expect(heading).toHaveCSS("display", "table-header-group");
  await expect(page.getByRole("button", { name: "Imprimer la semaine" })).toBeHidden();
});
