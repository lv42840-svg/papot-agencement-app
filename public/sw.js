const CACHE = "papot-static-v3";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("papot-") && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/_next/static/") && url.pathname !== "/papot-icon.svg") return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && !response.redirected) await cache.put(request, response.clone());
      return response;
    })(),
  );
});

const TASK_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

self.addEventListener("push", (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  const taskId = payload?.taskId;
  if (typeof taskId !== "string" || !TASK_ID.test(taskId)) return;
  event.waitUntil(
    self.registration.showNotification("Papot Agencement", {
      body: "Une nouvelle tâche t’a été affectée.",
      icon: "/papot-icon.svg",
      tag: `papot-task-${taskId}`,
      data: { taskId },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  const taskId = event.notification.data?.taskId;
  if (typeof taskId !== "string" || !TASK_ID.test(taskId)) return;
  event.notification.close();
  event.waitUntil(
    (async () => {
      const url = new URL(`/tasks?focus=${encodeURIComponent(taskId)}`, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((client) => client.url === url);
      if (existing) {
        existing.postMessage({ type: "papot-task-push-focus", taskId });
        await existing.focus();
      } else {
        await self.clients.openWindow(url);
      }
    })(),
  );
});
