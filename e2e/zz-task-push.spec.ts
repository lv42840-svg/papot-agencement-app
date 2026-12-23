import { expect, test } from "@playwright/test";

test("une alerte de tâche mène à la tâche après connexion et s'active par appareil", async ({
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
  expect((await request.post("/api/auth/login", { data: account })).ok()).toBe(true);
  const title = "Tâche ouverte depuis une notification";
  const created = await request.post("/api/desktop/entries", {
    data: { action: "create", rawText: title, priority: "NORMAL", tagIds: [] },
  });
  expect(created.ok()).toBe(true);
  const { focusEntryId: id } = await created.json();
  expect(
    (
      await request.post("/api/desktop/entries", {
        data: {
          action: "qualifyAssign",
          entryId: id,
          description: title,
          nextAction: title,
          assigneeName: "Audit Admin",
          dueDate: "2026-12-29",
          tagIds: [],
        },
      })
    ).ok(),
  ).toBe(true);

  // Simuler le fournisseur, sans envoyer une notification à un appareil réel.
  await page.addInitScript(() => {
    const fakeSubscription = {
      options: { applicationServerKey: new Uint8Array(65).buffer },
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/test-only" }),
      unsubscribe: async () => true,
    };
    let subscription: typeof fakeSubscription | null = null;
    const reg = {
      update: async () => undefined,
      pushManager: {
        getSubscription: async () => subscription,
        subscribe: async () => (subscription = fakeSubscription),
      },
    };
    Object.defineProperty(Notification, "requestPermission", { value: async () => "granted" });
    Object.defineProperty(navigator, "serviceWorker", {
      value: {
        getRegistration: async () => reg,
        register: async () => reg,
        ready: Promise.resolve(reg),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
  });
  let registered = false;
  await page.route("**/api/task-push", async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      expect(route.request().postDataJSON().endpoint).toBe(
        "https://fcm.googleapis.com/fcm/send/test-only",
      );
      registered = true;
    } else if (method === "DELETE") {
      registered = false;
    }
    await route.fulfill({ json: { publicKey: "A".repeat(87), active: registered } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/tasks?focus=${id}`);
  await expect(page).toHaveURL(new RegExp(`/login\\?task=${id}$`));
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks\\?focus=${id}$`));
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await page.getByRole("button", { name: "Activer les notifications", exact: true }).click();
  await expect(page.getByRole("button", { name: "Désactiver les notifications" })).toBeVisible();
  expect(registered).toBe(true);
  await page.getByRole("button", { name: "Désactiver les notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Activer les notifications", exact: true }),
  ).toBeVisible();
  expect(registered).toBe(false);
});
