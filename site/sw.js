// Offline mode: keeps the last version of the site and its data on the device, so the app still opens without a
// connection (e.g. in a basement lecture hall) and shows the numbers it had last, marked as old by the page.
//   - pages and data/*.json: from the network first (always fresh when online), the saved copy only when offline
//   - code, styles, icons: the saved copy at once, refreshed in the background (each deploy has new ?v= addresses)
// Only this site's own files: the map tiles and the sync service are left alone.
const CACHE = "rf-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

// Saves a copy, and drops older copies of the same file (code is stamped ?v=<commit>, so each deploy adds a new address)
async function save(req, res) {
  const c = await caches.open(CACHE), url = new URL(req.url);
  await c.put(req, res);
  if (url.search) for (const k of await c.keys()) {
    const u = new URL(k.url);
    if (u.pathname === url.pathname && u.search !== url.search) await c.delete(k);
  }
}

async function networkFirst(req, fresh = req) {
  try {
    const res = await fetch(fresh);
    if (res.ok) await save(req, res.clone());
    return res;
  } catch (e) {
    const hit = await caches.match(req, { ignoreSearch: req.mode === "navigate" });
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirst(req, e) {
  const hit = await caches.match(req);
  const fresh = fetch(req).then(async (res) => { if (res.ok) await save(req, res.clone()); return res; });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh;
}

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  const page = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
  // the data: always past the browser's own cache when online (GitHub Pages lets it keep files 10 minutes), saved
  // under its plain address
  if (url.pathname.includes("/data/")) return e.respondWith(networkFirst(new Request(url.href), new Request(url.href, { cache: "no-store" })));
  e.respondWith(page ? networkFirst(req) : cacheFirst(req, e));
});
