import { test, expect } from "@playwright/test";

test("Capture : purge à 7 jours et retrait manuel", async ({ page, request }) => {
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      username: "audit-admin",
      displayName: "Audit Admin",
      email: "audit@example.test",
      password: "Isolated-test-password-2026",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("audit-admin");
  await page.getByLabel("Mot de passe", { exact: true }).fill("Isolated-test-password-2026");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  const users = await (await page.request.get("/api/admin/users")).json();
  const userId = users.users.find(
    (user: { username: string }) => user.username === "audit-admin",
  ).id;
  // Seed the queue before Capture mounts, otherwise it may purge before the assertion page opens.
  const demoQueueIds = await page.evaluate(async (ownerUserId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("papot-agencement-mobile", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("entry-queue", { keyPath: "id" });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    const ids = {
      expired: crypto.randomUUID(),
      pending: crypto.randomUUID(),
      other: crypto.randomUUID(),
    };
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("entry-queue", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
        const store = tx.objectStore("entry-queue");
        for (const [kind, id] of Object.entries(ids)) {
          store.put({
            id,
            ownerUserId: kind === "other" ? "another-device-user" : ownerUserId,
            createdAt: new Date(
              Date.now() - (kind === "pending" ? 1 : 8) * 86_400_000,
            ).toISOString(),
            rawText: kind === "pending" ? "Capture à retirer manuellement" : "Capture expirée",
            priority: "NORMAL",
            tagIds: [],
            clientId: "",
            commercialCaseId: "",
            files: [new File(["document test"], "photo.jpg", { type: "image/jpeg" })],
          });
        }
      });
    } finally {
      db.close();
    }
    return ids;
  }, userId);
  await page.goto("/capture");
  const queueRegion = page.getByRole("region", { name: "Entrées en attente" });
  await expect(queueRegion.getByText("1 entrée en attente", { exact: true })).toBeVisible();
  await expect(page.getByText("1 entrée non envoyée a été supprimée après 7 jours.")).toBeVisible();
  await queueRegion.getByRole("button", { name: "Gérer" }).click();
  const removeDraft = queueRegion.getByRole("button", {
    name: /Retirer l’entrée : Capture à retirer/,
  });
  page.once("dialog", (dialog) => dialog.dismiss());
  await removeDraft.click();
  await expect(removeDraft).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await removeDraft.click();
  await expect(queueRegion).toHaveCount(0);
  const remainingQueueIds = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("papot-agencement-mobile", 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    try {
      return await new Promise<IDBValidKey[]>((resolve, reject) => {
        const read = db.transaction("entry-queue").objectStore("entry-queue").getAllKeys();
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result);
      });
    } finally {
      db.close();
    }
  });
  expect(remainingQueueIds).toEqual([demoQueueIds.other]);
});
