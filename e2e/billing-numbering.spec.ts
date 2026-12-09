import { expect, test } from "@playwright/test";

test("l’administrateur prévisualise et enregistre la reprise du compteur sans émettre", async ({
  page,
  request,
}) => {
  const account = { username: "audit-admin", password: "Isolated-test-password-2026" };
  const bootstrap = await request.post("/api/auth/bootstrap-admin", {
    data: {
      ...account,
      bootstrapToken: "isolated-e2e-bootstrap-token-only",
      displayName: "Audit Admin",
      email: "audit@example.test",
    },
  });
  expect([200, 409]).toContain(bootstrap.status());
  expect((await request.get("/api/admin/invoice-numbering")).status()).toBe(401);

  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/desktop-ready$/);
  await page.goto("/settings/billing");

  const settings = page.getByRole("region", { name: "Numérotation des factures" });
  await expect(settings.getByLabel("Format", { exact: true })).toHaveValue("FAC{AAAA}{MM}{N}");
  const save = settings.getByRole("button", { name: "Enregistrer la numérotation", exact: true });
  await settings.getByLabel("Compteur de la première facture Papot").fill("12266");
  await expect(settings.getByText(/^Aperçu à la date du jour :/)).toContainText(/FAC\d{6}12266/);
  await expect(save).toBeDisabled();
  await settings.getByRole("checkbox").check();
  await save.click();
  await expect(settings.getByRole("status")).toHaveText(
    "Numérotation enregistrée. Aucune facture émise.",
  );
  await page.reload();
  await expect(settings.getByLabel("Compteur de la première facture Papot")).toHaveValue("12266");
  await expect(settings.getByText(/^Prochain numéro réel au /)).toContainText(/FAC\d{6}12266/);
  await expect(save).toBeDisabled();
});
