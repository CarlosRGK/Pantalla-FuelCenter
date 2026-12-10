const CACHE_NAME = "rutarentable-v3";
const CORE_ASSETS = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith("rutarentable-") && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const path = new URL(event.request.url).pathname;
  const appPath = new URL(self.registration.scope).pathname;
  const isApp = event.request.mode === "navigate" &&
    [appPath, appPath + "index.html", appPath + "ruta-rentable-beta.html"].includes(path);

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = (isApp ? fetch(event.request, { cache: "no-cache" }) : fetch(event.request))
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return isApp && !response.ok && cached ? cached : response;
        })
        .catch(() => cached);
      // Check for app updates online, while still allowing offline use.
      return isApp ? network : cached || network;
    })
  );
});
