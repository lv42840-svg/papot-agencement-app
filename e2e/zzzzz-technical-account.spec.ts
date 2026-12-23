import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";

test("un compte technique admin reste traçable, mais hors personnel et responsables", async ({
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
  await page.goto("/settings/users");
  await page.getByLabel("Identifiant", { exact: true }).first().fill("audit-dot-tech");
  await page.getByLabel("Nom affiché", { exact: true }).first().fill("Dot fictif");
  await page.getByLabel("Adresse e-mail", { exact: true }).first().fill("dot-test@example.test");
  await page.getByLabel("Compte technique administrateur (hors personnel et affectations)").check();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("tous les droits");
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Créer l’utilisateur", exact: true }).click();
  await expect(page.getByText("Compte technique · hors personnel", { exact: true })).toBeVisible();

  const admin = await page.request.get("/api/admin/users", { maxRetries: 1 });
  expect(admin.ok()).toBe(true);
  const snapshot = await admin.json();
  const dot = snapshot.users.find((u: { username: string }) => u.username === "audit-dot-tech");
  expect(dot).toMatchObject({
    isTechnicalAccount: true,
    canManagePermissions: true,
    mustChangePassword: true,
  });
  for (const permissionModule of snapshot.modules)
    expect(dot.modulePermissions[permissionModule.key]).toBe("WRITE");
  for (const permission of snapshot.specialPermissions)
    expect(dot.specialPermissions).toContain(permission.key);
  expect(dot.specialPermissions).not.toContain("account.technical");
  // The marker is not a permission that can be added via the rights editor.
  const forgedMarker = await page.request.post("/api/admin/users", {
    data: {
      action: "replacePermissions",
      userId: dot.id,
      modules: [],
      specialPermissions: ["account.technical"],
    },
  });
  expect(forgedMarker.status()).toBe(400);
  const updated = await page.request.post("/api/admin/users", {
    data: {
      action: "replacePermissions",
      userId: dot.id,
      modules: snapshot.modules.map((m: { key: string }) => ({
        moduleKey: m.key,
        accessLevel: "WRITE",
      })),
      specialPermissions: dot.specialPermissions,
    },
  });
  expect(updated.ok()).toBe(true);
  expect((await updated.json()).users.find((u: { id: string }) => u.id === dot.id)).toMatchObject({
    isTechnicalAccount: true,
    canManagePermissions: true,
  });

  const planning = await page.request.get("/api/desktop/planning?year=2026", { maxRetries: 1 });
  expect(planning.ok()).toBe(true);
  const plan = await planning.json();
  expect(plan.peopleCapacity.map((p: { userId: string }) => p.userId)).not.toContain(dot.id);
  expect(plan.availableAccounts.map((p: { id: string }) => p.id)).not.toContain(dot.id);
  const entries = await page.request.get("/api/desktop/entries", { maxRetries: 1 });
  expect(entries.ok()).toBe(true);
  const entrySnapshot = await entries.json();
  expect(entrySnapshot.suggestedAssignees).not.toContain("Dot fictif");

  // Test the same isolated local storage fixture used by settings-permissions.spec.ts.
  // Local setup tokens are separate across dev route bundles; authenticate with a test-only hash.
  const db = new DatabaseSync(".papot-e2e/database.sqlite");
  try {
    const row = db
      .prepare("SELECT payload_json FROM local_business_snapshots WHERE resource_key = 'auth'")
      .get();
    if (typeof row !== "object" || row === null || !("payload_json" in row))
      throw Error("Missing isolated auth fixture");
    const fixture = JSON.parse(String(row.payload_json));
    const human = fixture.users.find(
      (user: { username: string }) => user.username === "audit-admin",
    );
    const tech = fixture.users.find((user: { id: string }) => user.id === dot.id);
    tech.passwordHash = human.passwordHash;
    tech.mustChangePassword = false;
    db.prepare(
      "UPDATE local_business_snapshots SET payload_json = ?, version = version + 1 WHERE resource_key = 'auth'",
    ).run(JSON.stringify(fixture));
  } finally {
    db.close();
  }
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { username: "audit-dot-tech", password: account.password },
      })
    ).ok(),
  ).toBe(true);
  expect((await page.request.get("/api/admin/users", { maxRetries: 1 })).ok()).toBe(true);

  const created = await page.request.post("/api/desktop/entries", {
    data: { action: "create", rawText: "TEST compte technique", priority: "NORMAL", tagIds: [] },
  });
  expect(created.ok()).toBe(true);
  const { focusEntryId: entryId } = await created.json();
  const assignment = {
    action: "qualifyAssign",
    entryId,
    description: "Test",
    nextAction: "Test",
    dueDate: "2026-12-29",
    tagIds: [],
  };
  const forbidden = await page.request.post("/api/desktop/entries", {
    data: { ...assignment, assigneeName: "Dot fictif" },
  });
  expect(forbidden.status()).toBe(400);
  const saved = await page.request.post("/api/desktop/entries", {
    data: { ...assignment, assigneeName: "Audit Admin" },
  });
  expect(saved.ok()).toBe(true);
  const payload = (await saved.json()).payload;
  const entry = payload.entries.find((e: { id: string }) => e.id === entryId);
  expect(entry).toMatchObject({ assigneeName: "Audit Admin", createdByName: "Dot fictif" });
  expect(entry.history.at(-1)).toMatchObject({ actorName: "Dot fictif" });

  const otherTech = await page.request.post("/api/admin/users", {
    data: {
      action: "create",
      technicalAdmin: true,
      username: "audit-dot-other",
      displayName: "Autre dot fictif",
      email: "other-test@example.test",
    },
  });
  expect(otherTech.status()).toBe(403);
});
