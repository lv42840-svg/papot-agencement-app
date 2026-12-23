import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  isAllowedPushEndpoint,
  newTaskAssignments,
  taskFocusHref,
  taskPushRecipient,
} from "@/lib/task-push/domain";

const id = "550e8400-e29b-41d4-a716-446655440000";
const previous = { id, status: "ASSIGNED" as const, assigneeName: "Élodie" };

describe("notifications de tâche", () => {
  it("notifie à l’affectation ou réaffectation, pas à l’édition ou clôture", () => {
    expect(newTaskAssignments([{ ...previous, status: "TO_QUALIFY" }], [previous])).toEqual([
      { entryId: id, assigneeKey: "elodie" },
    ]);
    expect(newTaskAssignments([previous], [{ ...previous, assigneeName: "  elodie " }])).toEqual(
      [],
    );
    expect(newTaskAssignments([previous], [{ ...previous, assigneeName: "Loan" }])).toEqual([
      { entryId: id, assigneeKey: "loan" },
    ]);
    expect(newTaskAssignments([previous], [{ ...previous, status: "DONE" }])).toEqual([]);
    expect(newTaskAssignments([{ ...previous, assigneeName: "Ancien nom" }], [previous])).toEqual([
      { entryId: id, assigneeKey: "elodie" },
    ]);
    expect(newTaskAssignments([], [previous])).toEqual([{ entryId: id, assigneeKey: "elodie" }]);
  });

  it("ne transmet pas à l’auteur ni aux comptes ambigus, désactivés ou non autorisés", () => {
    const user = {
      id: "staff",
      displayName: "Élodie",
      isActive: true,
      mustChangePassword: false,
      modulePermissions: { capture: "READ" },
    };
    expect(taskPushRecipient("elodie", [user], "actor")).toBe("staff");
    expect(
      taskPushRecipient(
        "elodie",
        [{ ...user, specialPermissions: ["account.technical"] }],
        "actor",
      ),
    ).toBe(null);
    expect(taskPushRecipient("elodie", [user], "staff")).toBe(null);
    expect(taskPushRecipient("elodie", [user, { ...user, id: "someone-else" }], "actor")).toBe(
      null,
    );
    expect(taskPushRecipient("elodie", [{ ...user, isActive: false }], "actor")).toBe(null);
    expect(taskPushRecipient("elodie", [{ ...user, modulePermissions: {} }], "actor")).toBe(null);
  });

  it("accepte les fournisseurs mobiles et aucun autre hôte", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/subscriber")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QfFx")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(
      true,
    );
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/test")).toBe(false);
    expect(isAllowedPushEndpoint("https://web.push.apple.com.example.org/test")).toBe(false);
    expect(isAllowedPushEndpoint("https://web.push.apple.com:444/test")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/test")).toBe(false);
  });

  it("affiche un aperçu générique et ouvre le lien de la tâche sur le même site", async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const showNotification = vi.fn(async () => undefined);
    const openWindow = vi.fn(async () => undefined);
    const waitUntil = vi.fn();
    const close = vi.fn();
    runInNewContext(readFileSync("public/sw.js", "utf8"), {
      URL,
      self: {
        addEventListener: (key: string, handler: (event: unknown) => void) =>
          handlers.set(key, handler),
        registration: { showNotification },
        location: { origin: "https://agencement.example.test" },
        clients: { matchAll: async () => [], openWindow },
      },
    });
    handlers.get("push")?.({
      data: { json: () => ({ taskId: id, title: "Client confidentiel" }) },
      waitUntil,
    });
    expect(showNotification).toHaveBeenCalledWith(
      "Papot Agencement",
      expect.objectContaining({
        body: "Une nouvelle tâche t’a été affectée.",
        data: { taskId: id },
      }),
    );
    handlers.get("notificationclick")?.({
      notification: { data: { taskId: id }, close },
      waitUntil,
    });
    await waitUntil.mock.lastCall?.[0];
    expect(close).toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith(`https://agencement.example.test${taskFocusHref(id)}`);
    handlers.get("notificationclick")?.({
      notification: { data: { taskId: "//other.example" }, close },
      waitUntil,
    });
    expect(openWindow).toHaveBeenCalledTimes(1);
  });
});
