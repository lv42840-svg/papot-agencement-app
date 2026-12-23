import { test, expect } from "@playwright/test";

test("Grand planning : une ligne Frais généraux / SAV réservant la capacité", async ({
  page,
  request,
}) => {
  const account = {
    username: "audit-admin",
    password: "Isolated-test-password-2026",
  };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
      ...account,
    },
  });
  expect([200, 409]).toContain(bootstrap.status());

  // Ce test vérifie le planning, pas la page de destination après connexion.
  const login = await page.request.post("/api/auth/login", { data: account });
  expect(login.ok(), await login.text()).toBe(true);
  await page.goto("/planning");

  const row = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "Frais généraux / SAV", exact: true }),
  });
  await expect(row).toHaveCount(1);
  const cell = row.locator("input:not([readonly])").first();
  const label = (await cell.getAttribute("aria-label"))!;
  const week = label.slice(-8);
  const year = week.slice(0, 4);
  // Retry one transport reset on read-only snapshots, never mutations.
  const snapshot = async () => {
    const response = await page.request.get(`/api/desktop/planning?year=${year}`, {
      maxRetries: 1,
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const before = await snapshot();
  const capacityForWeek = (data: typeof before) =>
    data.weeklyCapacity.find((capacity: { week: string }) => capacity.week === week);

  await cell.fill("12,5");
  await cell.press("Enter");
  await expect(page.getByText("Frais généraux / SAV enregistrés.", { exact: true })).toBeVisible();

  const saved = await snapshot();
  expect(saved.plannedOverheadHours[week]).toBe(12.5);
  expect(capacityForWeek(saved).firmAvailableHours).toBe(
    capacityForWeek(before).firmAvailableHours - 12.5,
  );
  expect(saved.rows).toEqual(before.rows);

  await page.reload();
  const reloaded = page.getByRole("textbox", { name: label, exact: true });
  await expect(reloaded).toHaveValue("12,5");
  await reloaded.fill("");
  await reloaded.press("Enter");
  await expect(page.getByText("Frais généraux / SAV enregistrés.", { exact: true })).toBeVisible();
  const cleared = await snapshot();
  expect(cleared.plannedOverheadHours[week]).toBeUndefined();
  expect(capacityForWeek(cleared)).toEqual(capacityForWeek(before));
});

test("Frais généraux / SAV : stockage, capacité et contrôle des semaines", async ({ request }) => {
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
  const year = new Date().getFullYear() + 1;
  const week = `${year}-W02`;
  const mutation = (targetWeek: string, hours: number) =>
    request.post("/api/desktop/planning", {
      data: { action: "setPlannedOverheadHours", year, week: targetWeek, hours },
    });
  const denied = await mutation(week, 12.5);
  expect(denied.status()).toBe(401);
  expect((await request.post("/api/auth/login", { data: account })).ok()).toBe(true);
  // Retry one transport reset on read-only snapshots, never mutations.
  const snapshot = async () => {
    const response = await request.get(`/api/desktop/planning?year=${year}`, { maxRetries: 1 });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const before = await snapshot();
  const cap = (data: typeof before) =>
    data.weeklyCapacity.find((entry: { week: string }) => entry.week === week);
  expect((await mutation(`${year + 1}-W02`, 5)).status()).toBe(400);
  const saved = await mutation(week, 12.5);
  expect(saved.ok(), await saved.text()).toBe(true);
  const after = await snapshot();
  expect(after.plannedOverheadHours).toEqual({ [week]: 12.5 });
  expect(cap(after).firmAvailableHours).toBe(cap(before).firmAvailableHours - 12.5);
  expect(cap(after).availableWithProvisionHours).toBe(
    cap(before).availableWithProvisionHours - 12.5,
  );
  expect(after.rows).toEqual(before.rows);
  expect((await mutation(week, 0)).ok()).toBe(true);
  const cleared = await snapshot();
  expect(cleared.plannedOverheadHours).toEqual({});
  expect(cap(cleared)).toEqual(cap(before));
});
