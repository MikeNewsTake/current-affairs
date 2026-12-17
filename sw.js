// Lets the app open quickly and work offline with the last headlines it saw.
const CACHE = "ca-v2";
const SHELL = ["./", "index.html", "app.js", "privacy.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // Always try the network first so news is fresh; fall back to the saved copy when offline.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        const key = url.pathname.endsWith("news.json") ? "news.json" : e.request;
        caches.open(CACHE).then((c) => c.put(key, copy));
        return res;
      })
      .catch(() => caches.match(url.pathname.endsWith("news.json") ? "news.json" : e.request))
  );
});
