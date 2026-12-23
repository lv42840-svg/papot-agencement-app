import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";

test("les réglages sont modifiables sans accès aux utilisateurs ou aux dossiers métier", async ({
  page,
  request,
}) => {
  const password = "Isolated-test-password-2026";
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      username: "audit-admin",
      displayName: "Audit Admin",
      email: "audit@example.test",
      password,
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  const login = async (username: string) => {
    const response = await page.request.post("/api/auth/login", { data: { username, password } });
    expect(response.status()).toBe(200);
  };
  await login("audit-admin");
  await page.goto("/settings/users");
  await expect(page.getByRole("link", { name: "Utilisateurs et droits" })).toBeVisible();

  const username = "audit-settings";
  const created = await page.request.post("/api/admin/users", {
    data: {
      action: "create",
      username,
      displayName: "Audit Settings",
      email: "settings@example.test",
    },
  });
  expect(created.status()).toBe(200);
  const { users } = await created.json();
  const userId = users.find((user: { username: string }) => user.username === username).id;
  // Seed the password only in Playwright’s isolated SQLite fixture. The local
  // development server's setup-token map is separate across route bundles.
  const db = new DatabaseSync(".papot-e2e/database.sqlite");
  try {
    const row = db
      .prepare("SELECT payload_json FROM local_business_snapshots WHERE resource_key = 'auth'")
      .get();
    if (typeof row !== "object" || row === null || !("payload_json" in row))
      throw new Error("Missing isolated auth fixture");
    const fixture = JSON.parse(String(row.payload_json));
    const admin = fixture.users.find(
      (user: { username: string }) => user.username === "audit-admin",
    );
    const delegated = fixture.users.find((user: { id: string }) => user.id === userId);
    delegated.passwordHash = admin.passwordHash;
    delegated.mustChangePassword = false;
    db.prepare(
      "UPDATE local_business_snapshots SET payload_json = ?, version = version + 1 WHERE resource_key = 'auth'",
    ).run(JSON.stringify(fixture));
  } finally {
    db.close();
  }
  const grant = async (accessLevel: "READ" | "WRITE") => {
    const response = await page.request.post("/api/admin/users", {
      data: {
        action: "replacePermissions",
        userId,
        modules: [{ moduleKey: "settings", accessLevel }],
        specialPermissions: [],
      },
    });
    expect(response.status()).toBe(200);
  };
  // Retry one transport reset on read-only GETs, never HTTP errors or mutations.
  await grant("READ");
  await login(username);
  await page.goto("/settings/company");
  await expect(page).toHaveURL(/\/desktop-ready$/);
  expect((await page.request.get("/api/admin/company-profile", { maxRetries: 1 })).status()).toBe(
    403,
  );

  await login("audit-admin");
  const pennyStatus = (await page.request.get("/api/admin/pennylane", { maxRetries: 1 })).status();
  expect([200, 502]).toContain(pennyStatus);
  await grant("WRITE");
  await login(username);
  await page.goto("/desktop-ready");
  await page.getByRole("link", { name: "Paramètres", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/company$/);
  await expect(page.getByRole("link", { name: "Utilisateurs et droits" })).toHaveCount(0);
  for (const [section, api] of [
    ["company", "company-profile"],
    ["entries", "entry-tags"],
    ["billing", "invoice-numbering"],
    ["emails", "quote-email-settings"],
    ["chantiers", "chantiers/folder-template"],
    ["pennylane", "pennylane"],
    ["intercompany", "intercompany-rate"],
  ]) {
    expect((await page.goto("/settings/" + section))?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp("/settings/" + section + "$"));
    expect((await page.request.get("/api/admin/" + api, { maxRetries: 1 })).status()).toBe(
      api === "pennylane" ? pennyStatus : 200,
    );
  }
  await page.getByLabel("Taux horaire (€/h)").fill("52,50");
  await page.getByRole("button", { name: "Enregistrer le taux" }).click();
  await expect(page.getByText("Taux enregistré.", { exact: false })).toBeVisible();
  expect(
    await (await page.request.get("/api/admin/intercompany-rate", { maxRetries: 1 })).json(),
  ).toEqual({
    hourlyRateCents: 5250,
  });

  for (const route of [
    "/api/admin/users",
    "/api/desktop/entries",
    "/api/desktop/billing",
    "/api/desktop/intercompany",
  ]) {
    const result = await page.request.get(route, { maxRetries: 1 });
    expect(result.status()).toBe(403);
  }
  expect(
    (
      await page.request.post("/api/admin/users", {
        data: { action: "replacePermissions", userId, modules: [], specialPermissions: [] },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.post("/api/admin/intercompany-rate", {
        headers: { origin: "https://other.invalid" },
        data: { hourlyRateCents: 5550 },
      })
    ).status(),
  ).toBe(403);
  await page.goto("/settings/users");
  await expect(page).toHaveURL(/\/desktop-ready$/);

  await login("audit-admin");
  // Retry one transport reset on read-only GETs, never HTTP errors or mutations.
  await grant("READ");
  await login(username);
  expect((await page.request.get("/api/admin/intercompany-rate", { maxRetries: 1 })).status()).toBe(
    403,
  );
});
