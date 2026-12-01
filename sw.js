self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const files = new URL("files/", self.registration.scope).href;
  if (!url.href.startsWith(files)) return;
  e.respondWith(
    caches.open("design-files")
      .then((c) => c.match(url.origin + url.pathname))
      .then((hit) => hit || new Response("", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } }))
  );
});
