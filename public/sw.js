const CACHE_VERSION = "plantcare-v4";

console.info("[PlantCare PWA] Service worker script evaluated", { cacheVersion: CACHE_VERSION });

const APP_SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", event => {
  console.info("[PlantCare PWA] Installing service worker", { cacheVersion: CACHE_VERSION });
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache => cache.addAll(APP_SHELL))
  );
});

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") {
    console.info("[PlantCare PWA] SKIP_WAITING received");
    self.skipWaiting();
  }
});

self.addEventListener("activate", event => {
  console.info("[PlantCare PWA] Activating service worker", { cacheVersion: CACHE_VERSION });
  event.waitUntil(
    Promise.all([
      caches.keys().then(keys =>
        Promise.all(
          keys
            .filter(key => key.startsWith("plantcare-") && key !== CACHE_VERSION)
            .map(key => caches.delete(key))
        )
      ),
      self.clients.claim(),
    ])
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // Never cache authenticated or user-specific API responses.
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request, { cache: "no-store" })
        .then(async response => {
          if (response.ok && response.type === "basic") {
            const cache = await caches.open(CACHE_VERSION);
            await cache.put("/index.html", response.clone());
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/index.html");
          return cached || Response.error();
        })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then(async cached => {
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok && response.type === "basic") {
          const cache = await caches.open(CACHE_VERSION);
          await cache.put(event.request, response.clone());
        }
        return response;
      })
    );
  }
});
