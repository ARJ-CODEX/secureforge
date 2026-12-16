/* SecureForge offline service worker. Copyright (c) A.R.J. All rights reserved.
   Required shell assets must cache; optional binary icons are cached
   best-effort so a missing PNG/ICO (for example in a text-only snapshot)
   never breaks installation or offline use. */
const CACHE = "secureforge-v5";
const REQUIRED = ["./", "index.html", "style.css", "core.js", "guide.js", "app.js",
  "manifest.webmanifest", "icon.svg"];
const OPTIONAL = ["icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "apple-touch-icon.png", "favicon.ico"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(REQUIRED);
    await Promise.allSettled(OPTIONAL.map(asset => c.add(asset)));
  }).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit =>
    hit || fetch(e.request).then(res => {
      const copy = res.clone();
      if (res.ok && new URL(e.request.url).origin === location.origin)
        caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => {
      // Offline navigation falls back to the shell; a missing optional
      // asset simply fails instead of returning HTML in its place.
      if (e.request.mode === "navigate") return caches.match("index.html");
      return new Response("", { status: 504, statusText: "Offline asset unavailable" });
    })));
});
