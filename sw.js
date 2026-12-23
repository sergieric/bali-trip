// Keeps the app files on the phone so it opens without signal. Trip data is kept by boot.js, not here.
const V = "bali-v1";
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => c.addAll(["./", "index.html", "boot.js", "app.js", "mrsplit.js", "swipe.js", "config.js", "manifest.webmanifest", "icons/icon-192.png"]).catch(() => {})).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET") return; // backend calls always go to the network
  if (u.origin === location.origin) {
    // network first for pages and code so updates arrive; fall back to the copy on the phone
    e.respondWith(fetch(r).then(res => { if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); } return res; }).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match("index.html"))));
  } else if (/cdnjs\.cloudflare\.com|fonts\.(googleapis|gstatic)\.com/.test(u.host)) {
    e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put(r, c)); return res; })));
  }
});
