// Lets the app open quickly and work offline with the last headlines it saw.
const CACHE = "ca-v10";
const SHELL = ["./", "index.html", "app.js", "app.js?v=12", "privacy.html", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// The headlines and Mike's Pick are fetched with a changing ?t=… so they are always fresh: keep one saved copy of each.
const fileKey = (url) => ["news.json", "picks.txt"].find((f) => url.pathname.endsWith(f));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // Always try the network first so news is fresh; fall back to the saved copy when offline.
  e.respondWith(
    // "no-cache" makes the phone check with the server every time, so app updates arrive straight away.
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        const key = fileKey(url) || e.request;
        caches.open(CACHE).then((c) => c.put(key, copy));
        return res;
      })
      .catch(() => caches.match(fileKey(url) || e.request))
  );
});
