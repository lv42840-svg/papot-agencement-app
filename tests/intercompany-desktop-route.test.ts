import { beforeEach, describe, expect, it, vi } from "vitest";

const stubs = vi.hoisted(() => ({
  currentUser: vi.fn(),
  listSpecialPermissions: vi.fn(),
  available: vi.fn(),
  loadChantiers: vi.fn(),
  list: vi.fn(),
  mutate: vi.fn(),
  setRate: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: stubs.currentUser }));
vi.mock("@/lib/auth/permissions", () => ({ listSpecialPermissions: stubs.listSpecialPermissions }));

vi.mock("@/lib/auth/user-admin", () => ({
  userAdminErrorStatus: (error: string) => (error === "AUTH_REQUIRED" ? 401 : 403),
}));
vi.mock("@/lib/chantiers/create-repository", () => ({
  createChantiersRepository: () => ({ load: stubs.loadChantiers }),
}));
vi.mock("@/lib/intercompany/availability", () => ({
  sharedIntercompanyAvailable: stubs.available,
}));
vi.mock("@/lib/intercompany/service", () => ({
  listIntercompany: stubs.list,
  mutateIntercompany: stubs.mutate,
  setIntercompanyHourlyRate: stubs.setRate,
  intercompanyErrorStatus: (error: unknown) =>
    error instanceof Error && error.message === "INTERCOMPANY_PROJECT_NOT_FOUND"
      ? { error: "INTERCOMPANY_PROJECT_NOT_FOUND", status: 404 }
      : { error: "INTERCOMPANY_UNAVAILABLE", status: 503 },
}));

import { GET, POST } from "@/app/api/desktop/intercompany/route";

const projectId = "2eb10e7c-8a7f-4dcf-96d2-af20ec3e40da";
const missingProjectId = "431d1730-ca57-40a4-b47d-ad1fe6352bf7";
const entryId = "ae963c43-65db-4243-a321-cc10d0b64e8f";
const origin = "https://agencement.papot.app";
const create = {
  action: "CREATE",
  id: entryId,
  date: "2026-12-07",
  kind: "ADVANCE",
  payer: "LIBERAL",
  amountCents: 44_000,
  label: "Quincaillerie",
  projectId,
};

function post(
  body = JSON.stringify(create),
  requestOrigin = origin,
  contentType = "application/json",
) {
  return new Request(origin + "/api/desktop/intercompany", {
    method: "POST",
    headers: {
      host: "agencement.papot.app",
      origin: requestOrigin,
      "content-type": contentType,
    },
    body,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  stubs.available.mockReturnValue(true);
  stubs.currentUser.mockResolvedValue({
    id: "admin",
    displayName: "Admin de test",
    canManagePermissions: true,
  });
  stubs.listSpecialPermissions.mockResolvedValue([]);
  stubs.loadChantiers.mockResolvedValue({
    chantiers: [
      {
        id: projectId,
        name: "Chantier de test",
        reference: "CH-007",
        status: "DONE",
        contactEmail: "private@example.test",
      },
    ],
  });
  stubs.list.mockResolvedValue({
    entries: [],
    confirmedBalanceCents: 0,
    pendingBalanceCents: 0,
  });
  stubs.mutate.mockResolvedValue(undefined);
});

describe("route Agencement du tableau intersociétés", () => {
  it.each([
    ["AUTH_REQUIRED", 401],
    ["PASSWORD_CHANGE_REQUIRED", 403],
    ["ADMIN_FORBIDDEN", 403],
  ])("refuse %s avant de lire ou de modifier", async (code, status) => {
    stubs.currentUser.mockResolvedValue(
      code === "AUTH_REQUIRED"
        ? null
        : {
            id: "other",
            canManagePermissions: false,
            mustChangePassword: code === "PASSWORD_CHANGE_REQUIRED",
          },
    );
    expect((await GET()).status).toBe(status);
    expect((await POST(post())).status).toBe(status);
    expect(stubs.list).not.toHaveBeenCalled();
    expect(stubs.loadChantiers).not.toHaveBeenCalled();
    expect(stubs.mutate).not.toHaveBeenCalled();
  });

  it("autorise uniquement la lecture après attribution du droit dédié, puis le retire sans changer le rôle", async () => {
    stubs.currentUser.mockResolvedValue({
      id: "reader",
      canManagePermissions: false,
      mustChangePassword: false,
    });
    stubs.listSpecialPermissions.mockResolvedValue(["intercompany.view"]);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ canWrite: false });
    expect(stubs.listSpecialPermissions).toHaveBeenCalledWith("reader");
    expect((await POST(post())).status).toBe(403);
    expect(stubs.mutate).not.toHaveBeenCalled();
    stubs.listSpecialPermissions.mockResolvedValue([]);
    expect((await GET()).status).toBe(403);
    expect(stubs.list).toHaveBeenCalledTimes(1);
  });

  it("n’enregistre le taux que pour l’administrateur depuis la même origine", async () => {
    const input = JSON.stringify({ action: "SET_HOURLY_RATE", hourlyRateCents: 4800 });
    expect((await POST(post(input, "https://concept.papot.app"))).status).toBe(403);
    expect(stubs.setRate).not.toHaveBeenCalled();
    const update = await POST(post(input));
    expect(await update.json()).toEqual({ hourlyRateCents: 4800 });
    expect(stubs.setRate).toHaveBeenCalledWith(4800);
    expect(stubs.mutate).not.toHaveBeenCalled();
    stubs.currentUser.mockResolvedValue({
      id: "editor",
      displayName: "Gestion test",
      canManagePermissions: false,
    });
    stubs.listSpecialPermissions.mockResolvedValue(["intercompany.write"]);
    expect((await POST(post(input))).status).toBe(403);
    expect(stubs.setRate).toHaveBeenCalledTimes(1);
  });

  it("permet la gestion du registre sans droit admin et retire immédiatement le droit", async () => {
    stubs.currentUser.mockResolvedValue({
      id: "editor",
      displayName: "Gestion test",
      canManagePermissions: false,
    });
    stubs.listSpecialPermissions.mockResolvedValue(["intercompany.write"]);
    expect(await (await GET()).json()).toMatchObject({ canWrite: true });
    expect((await POST(post())).status).toBe(200);
    expect(stubs.mutate).toHaveBeenCalledWith(
      create,
      { entity: "LIBERAL", name: "Gestion test" },
      expect.any(Function),
    );
    stubs.listSpecialPermissions.mockResolvedValue(["intercompany.view"]);
    expect(await (await GET()).json()).toMatchObject({ canWrite: false });
    expect((await POST(post())).status).toBe(403);
    expect(stubs.mutate).toHaveBeenCalledTimes(1);
  });

  it("n’ouvre pas d’instance locale autonome en mode hors ligne", async () => {
    stubs.available.mockReturnValue(false);
    expect((await GET()).status).toBe(503);
    expect((await POST(post())).status).toBe(503);
    expect(stubs.list).not.toHaveBeenCalled();
    expect(stubs.loadChantiers).not.toHaveBeenCalled();
    expect(stubs.mutate).not.toHaveBeenCalled();
  });

  it("n'autorise pas de mutations cross-origin ou de faux origin", async () => {
    for (const invalidOrigin of [
      "https://concept.papot.app",
      origin + "/",
      origin + "@example.test",
      "null",
    ]) {
      expect((await POST(post(JSON.stringify(create), invalidOrigin))).status).toBe(403);
    }
    expect(stubs.mutate).not.toHaveBeenCalled();
  });

  it("renvoie uniquement les identifiants et libellés de chantier côté Agencement", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      entity: "LIBERAL",
      canWrite: true,
      entries: [],
      confirmedBalanceCents: 0,
      pendingBalanceCents: 0,
      projects: [{ id: projectId, label: "CH-007 · Chantier de test" }],
    });
  });

  it("dérive l'entité et le nom de la session et résout un chantier local, même clôturé", async () => {
    stubs.mutate.mockImplementation(async (body, actor, resolveProject) => {
      expect(body).toEqual(create);
      expect(actor).toEqual({ entity: "LIBERAL", name: "Admin de test" });
      expect(await resolveProject(create.projectId)).toEqual({
        id: projectId,
        label: "CH-007 · Chantier de test",
      });
      expect(await resolveProject(missingProjectId)).toBeNull();
    });
    const response = await POST(post());
    expect(response.status).toBe(200);
    expect(stubs.loadChantiers).toHaveBeenCalledTimes(1);
    expect(stubs.list).toHaveBeenCalledTimes(1);
  });

  it("rejette les documents mal formés et ne révèle aucun détail de stockage", async () => {
    expect((await POST(post("{"))).status).toBe(400);
    expect((await POST(post(JSON.stringify(create), origin, "application/jsonp"))).status).toBe(
      400,
    );
    expect(stubs.mutate).not.toHaveBeenCalled();
    stubs.mutate.mockRejectedValueOnce(new Error("postgres://secret@example.test"));
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "INTERCOMPANY_UNAVAILABLE" });
  });
});
