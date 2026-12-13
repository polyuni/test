// Favourites sync for the room finder: a Cloudflare Worker with one KV namespace (bound as FAVS).
// No accounts: a sync code like "blue-tiger-4821" is the key, and the value is only the list of favourites.
//
//   GET /favs/<code>          → {"favs": [...], "updated": <ms>}   ({"favs": [], "updated": 0} for a new code)
//   PUT /favs/<code>          ← {"favs": [...], "updated": <ms>}   (replaces the list; the newest change wins)
//   GET /favs/<code>/history  → {"versions": [{"favs": [...], "updated": <ms>}, ...]}   (newest first)
// Every PUT that changes the list keeps the list it replaces in the history (last VERSIONS), so the site can undo
// a change or bring back an older list. Restoring is just a PUT of the old list.
//
// Only the website may call it from a browser (CORS); entries expire after ~13 months without a change.
// Setup: see "Favourites sync" in the README.

const ORIGINS = ["https://polyuni.github.io"]; // the site (http://localhost:<port> is allowed for testing)
const CODE = /^[a-z]{3,10}-[a-z]{3,10}-\d{4}$/;
const MAX_FAVS = 300, MAX_LEN = 200, MAX_BODY = 40_000;
const TTL = 400 * 24 * 3600; // seconds
const VERSIONS = 30;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
    const cors = allowed ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, PUT",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    } : {};
    const json = (status, body) => new Response(JSON.stringify(body), {
      status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });

    if (req.method === "OPTIONS") return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    if (!allowed) return json(403, { error: "origin not allowed" });

    const m = new URL(req.url).pathname.match(/^\/favs\/([^/]+)(\/history)?$/);
    if (!m || !CODE.test(m[1])) return json(404, { error: "unknown path or invalid code" });
    const key = `favs:${m[1]}`, histKey = `hist:${m[1]}`;

    if (m[2]) {
      if (req.method !== "GET") return json(405, { error: "method not allowed" });
      const v = await env.FAVS.get(histKey);
      return json(200, { versions: v ? JSON.parse(v) : [] });
    }

    if (req.method === "GET") {
      const v = await env.FAVS.get(key);
      return json(200, v ? JSON.parse(v) : { favs: [], updated: 0 });
    }

    if (req.method === "PUT") {
      const text = await req.text();
      if (text.length > MAX_BODY) return json(413, { error: "too large" });
      let body;
      try { body = JSON.parse(text); } catch { return json(400, { error: "not JSON" }); }
      const favs = body?.favs, updated = body?.updated;
      const valid = Array.isArray(favs) && favs.length <= MAX_FAVS && Number.isFinite(updated) && updated > 0
        && favs.every((f) => typeof f === "string" && f.length <= MAX_LEN && /^(space|room):/.test(f));
      if (!valid) return json(400, { error: "expected {favs: [\"space:…\" | \"room:…\"], updated: <ms>}" });
      const value = { favs: [...new Set(favs)], updated };
      // the list being replaced goes into the history, if this changes it
      const old = JSON.parse((await env.FAVS.get(key)) || "null");
      const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
      if (old?.updated && !same(old.favs, value.favs)) {
        const hist = JSON.parse((await env.FAVS.get(histKey)) || "[]");
        await env.FAVS.put(histKey, JSON.stringify([{ favs: old.favs, updated: old.updated }, ...hist].slice(0, VERSIONS)), { expirationTtl: TTL });
      }
      await env.FAVS.put(key, JSON.stringify(value), { expirationTtl: TTL });
      return json(200, value);
    }

    return json(405, { error: "method not allowed" });
  },
};
