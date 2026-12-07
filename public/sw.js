/* DEVXTRADES service worker — offline app shell, never stale prices, never cached private pages after sign-out. */
const VERSION = "dx-v3";
const SHELL_CACHE = `${VERSION}-shell`;
const STATIC_CACHE = `${VERSION}-static`;

// "/" is not precached: it is a private page (signed-in only) and would be a redirect to /login here.
const SHELL = ["/offline", "/manifest.webmanifest", "/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never serve cached market data: freshness correctness beats offline convenience.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              error: {
                code: "OFFLINE",
                message: "You are offline. DEVXTRADES does not serve cached prices as if they were live.",
              },
            }),
            { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
          ),
      ),
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only real pages are kept for offline use: never the sign-in page, a redirect to it, or an error page.
          // Signing out deletes every cache (src/lib/client/signOut.ts), so nothing private survives it.
          if (response.ok && !response.redirected && response.type === "basic" && url.pathname !== "/login") {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || (await caches.match("/offline")) || Response.error();
        }),
    );
    return;
  }

  // Static assets: network first (fresh code after every update, correct in dev), cache only as the offline
  // fallback. Production chunks are content-hashed and HTTP-cached by the browser anyway.
  if (url.pathname.startsWith("/_next/static/") || /.(css|js|png|jpg|svg|webp|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || Response.error()),
    );
    return;
  }

  event.respondWith(
    fetch(request).catch(async () => (await caches.match(request)) || Response.error()),
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "DEVXTRADES alert", body: "A saved alert condition matched." };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch (e) {
    /* keep default payload */
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: payload.tag || "devxtrades",
      data: { url: payload.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const target = (event.notification.data && event.notification.data.url) || "/";
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});