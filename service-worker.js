const CACHE_NAME = "fofisano-shell-v2";
const ASSETS = [
  "./", "index.html", "styles.css", "data.js", "logic.js", "hiit.js", "api.js", "app.js",
  "pwa.js", "manifest.json", "icons/icon-192.png", "icons/icon-512.png"
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("fofisano-shell-") && key !== CACHE_NAME)
    .map(key => caches.delete(key)))));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search || !ASSETS.includes(url.href)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        } catch (error) { console.error("No se pudo actualizar la caché de la interfaz:", error); }
      }
      return response;
    } catch (error) {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      throw error;
    }
  })());
});
