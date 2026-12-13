import { buildingLabel, bnamePrefix, BUILDINGS, campusOf, campusLabel, campusLabelHtml, HOME_ICON, uniOf, roomTitle, placeOrder, distance, formatDistance, roomStatus, dayTimeline, occupancyLevel, vsUsual, hhmm, openingStatus, walkMinutes, shortStay, daySchedule, esc, getJSON, withExtra } from "./logic.js";
import * as mensa from "./mensa.js";
import * as sync from "./sync.js";
import * as trends from "./trends.js";

const ETH = "https://ethz.ch";
const $ = (s) => document.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ---- anonymous visit statistics, the same as Poly+Uni Agenda (no cookies, see api/stats.py).
// Open the site once with ?notrack=1 to leave a device out (?notrack=0 to count it again).
const STATS = (() => {
  let off = true; // no stats server on GitHub Pages (was: location.protocol === "file:" || navigator.webdriver || navigator.doNotTrack === "1")
  const first = new URLSearchParams(location.search);
  const campaign = first.get("ref") || first.get("utm_source") || "";
  try {
    if (first.get("notrack") === "1") localStorage.setItem("rf.notrack", "1");
    if (first.get("notrack") === "0") localStorage.removeItem("rf.notrack");
    if (localStorage.getItem("rf.notrack") === "1") off = true;
  } catch {}
  const send = (d) => {
    if (off) return;
    try {
      const body = JSON.stringify(d);
      if (!(navigator.sendBeacon && navigator.sendBeacon("api/hit", new Blob([body], { type: "text/plain" }))))
        fetch("api/hit", { method: "POST", body, keepalive: true }).catch(() => {});
    } catch {}
  };
  let lastQ = "", qTimer;
  return {
    view() {
      const ref = document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer : "";
      // new or returning: only the date of the last visit is kept, on this device; just the bucket is sent
      let ret = "new";
      try {
        const last = localStorage.getItem("rf.last"), today = new Date().toISOString().slice(0, 10);
        if (last) ret = (new Date(today) - new Date(last)) / 864e5 <= 7 ? "week" : "older";
        localStorage.setItem("rf.last", today);
      } catch { ret = ""; }
      send({ t: "view", ref, lang: navigator.language || "", utm: campaign, ret });
    },
    search(q) {
      clearTimeout(qTimer); q = q.trim().toLowerCase();
      if (q.length >= 2) qTimer = setTimeout(() => { if (q !== lastQ) { lastQ = q; send({ t: "search", q }); } }, 1800);
    },
    filter(name) { send({ t: "filter", on: [name] }); },
    click(how, title, building) { send({ t: "click", how, title, building }); },
    act(kind) { send({ t: kind }); },
  };
})();

// Campus chips: the label is the campus name (campusOf). Only the campuses of the chosen university show.
const CAMPUS = [
  ["zentrum", "Zentrum"], ["hongg", "Hönggerberg"], ["irchel", "Irchel"], ["oerlikon", "Oerlikon"],
].map(([k, name]) => [k, name, (x) => x.campus === name]);
const isCampus = ([k]) => CAMPUS.some(([c]) => c === k);
const FILTERS = {
  spaces: [...CAMPUS], // the rest is in Filters (state.sf, PANEL.spaces)
  rooms: [...CAMPUS],  // the rest is in Filters (state.rf, PANEL.rooms)
  trends: [...CAMPUS], // the Trends tab: campus chips (and "★ Favourites only", see render)
  mensa: [...CAMPUS], // the rest is in Filters (state.mensaHide, mensa.js hiddenDish)
};

const state = {
  tab: store.get("startTab", "") || store.get("tab", "spaces"), // Settings → "Open on", else the tab used last
  uni: store.get("uni", "both"), // "eth" | "uzh" | "both", shared with the map
  on: store.get("filters", { spaces: [], rooms: ["free"] }),
  q: "",
  pos: null,       // [lat, lon] once located
  watch: null,
  day: 0,          // free rooms: days from today (0-6)
  time: "now",     // free rooms: "now" or "HH:MM"
  spaces: [], rooms: [], updated: null, roomsAt: null,
  opened: new Set(), // free rooms: titles whose full day schedule is shown
  openSpaces: new Set(), // study spaces: titles whose details and forecast are shown
  fday: new Map(),       // study spaces: title → weekday shown in the forecast (0 = Mon), default today
  favs: new Set(store.get("favs", [])), // favourites: "space:<title>" / "room:<title>", saved on this device
  favFirst: store.get("favFirst", true), // the "★ Favourites first" chip
  // the Mensa tab (site/mensa.js): which view, sort, ♥ only, meal (null: by the time on Today, both on the others;
  // "lunch" | "dinner" | "both"), the week's day
  mensa: { view: store.get("mview", "today"), sort: store.get("msort", "price"), favOnly: false, meal: null, wday: "all", day: null, one: null },
  // Mensa → Filters: {vegan, vegi, beef, pork, poultry, fish, soup, dessert, buffet, trucks: 1 only these / -1 hide, words: "Tagessuppe, Curry", min, max (CHF)}
  mensaHide: store.get("mensaHide", {}), profNew: false,
  // Classrooms and Libraries → Filters (PANEL below): {key: 1 only these / -1 hide, seats, dur, bx: {building: 1 / -1}, …}
  rf: store.get("roomF", null), sf: store.get("spaceF", null),
  prof: { mensa: store.get("mProfile", null), rooms: store.get("rProfile", null), spaces: store.get("sProfile", null) }, // the profile on, per tab
  menus: null, menuHist: null, trucks: null, group: store.get("priceGroup", 0), // group: whose prices (Student, Staff, External)
  dd: null, // the open filter dropdown ("campus" | "more"), kept across re-renders
  emptiest: store.get("emptiest", false), // the "Emptiest first" chip (libraries): by occupancy only, ignoring distance and home campus
  hidden: new Set(store.get("hidden", [])), // places you hid ("space:…" / "room:…"): left out everywhere; Settings lists them
  cmp: new Set(store.get("compare", [])),   // libraries picked with ⇄ for the compare window (titles, 2–4)
  home: store.get("home", ""), // home campus ("Hönggerberg", …, "" = none): listed first, Trends and the map start there
  // Trends tab (site/trends.js): period (null = the current one), the hour of each card, the day to plan
  trMeta: null,
  tr: {
    period: store.get("trPeriod", null), best: 10, stay: 2, heat: 10, cmp: 10, from: 9, until: 17, bday: "week", bopen: null,
    kind: store.get("trKind", "all"), cday: "week",
    day: [0, 1, 2, 3, 4].includes((new Date().getDay() + 6) % 7) ? (new Date().getDay() + 6) % 7 : 0, // today, or Monday at the weekend
    open: new Set(), favOnly: false, cmp: null, // cmp: set below (the same set as state.cmp)
  },
};
// saved filters from an older version may lack a tab (or be something else entirely)
if (!state.on || typeof state.on !== "object") state.on = {};
for (const [k, d] of [["spaces", []], ["rooms", ["free"]], ["trends", []], ["mensa", []]]) if (!Array.isArray(state.on[k])) state.on[k] = d;
// older filters: "only vegetarian/vegan" chips and true for "hide" → the Filters' tags (1 only, -1 hide)
if (!state.mensaHide || typeof state.mensaHide !== "object") state.mensaHide = {};
for (const [k, v] of Object.entries(state.mensaHide)) if (v === true) state.mensaHide[k] = -1;
for (const k of ["vegi", "vegan"]) if (state.on.mensa.includes(k)) { state.mensaHide[k] = 1; state.on.mensa = state.on.mensa.filter((x) => x !== k); }
store.set("mensaHide", state.mensaHide); store.set("filters", state.on);
if (state.prof.mensa) state.mensa.meal = store.get("mProfiles", []).find((p) => p.name === state.prof.mensa)?.meal ?? null; // the profile on: its meal too
// the old chips ("Free now", "50+ seats", "Open now", …) → the Filters
const OLD_S = ["open", "live", "calm", "sockets", "food"];
if (!state.rf || typeof state.rf !== "object") state.rf = { free: state.on.rooms.includes("free") ? 1 : 0, ...(state.on.rooms.includes("big") ? { seats: 50 } : {}) };
if (!state.sf || typeof state.sf !== "object") state.sf = Object.fromEntries(OLD_S.filter((k) => state.on.spaces.includes(k)).map((k) => [k, 1]));
state.on.rooms = state.on.rooms.filter((k) => CAMPUS.some(([c]) => c === k)); state.on.spaces = state.on.spaces.filter((k) => CAMPUS.some(([c]) => c === k));
store.set("roomF", state.rf); store.set("spaceF", state.sf); store.set("filters", state.on);
if (!["spaces", "rooms", "trends", "mensa"].includes(state.tab)) state.tab = "spaces";
state.tr.cmp = state.cmp;

// The moment the free-rooms tab looks at.
function when() {
  const d = new Date();
  if (state.day === 0 && state.time === "now") return d;
  d.setDate(d.getDate() + state.day);
  const [h, m] = (state.time === "now" ? "08:00" : state.time).split(":");
  d.setHours(+h, +m, 0, 0);
  return d;
}
const isNow = () => state.day === 0 && state.time === "now";
function whenLabel() {
  if (isNow()) return "now";
  const day = state.day === 0 ? "today" : state.day === 1 ? "tomorrow" : when().toLocaleDateString("en-GB", { weekday: "short" });
  return `${day} ${hhmm(when())}`;
}

// "17:29", or "Fri 17:29" when it isn't from today, so stale data doesn't pass for fresh.
const stamp = (d) => d.toDateString() === new Date().toDateString() ? hhmm(d) : `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${hhmm(d)}`;

// Spaces and rooms share one shape: title, building, campus, coord, seats, link (floor plan).
async function loadSpaces() {
  const [spaces, avail, uzh, fc, tr, run, health, extra] = await Promise.all([getJSON("data/spaces.json"), getJSON("data/availability.json"),
    getJSON("data/uzh_spaces.json").catch(() => ({ spaces: [] })), // UZH missing: ETH still works
    getJSON("data/forecast.json").catch(() => ({ spaces: {} })), // see scripts/forecast.py
    getJSON("data/trends.json").catch(() => null), // see scripts/trends.py
    getJSON("data/status.json").catch(() => null), // written by every update run
    getJSON("data/health.json").catch(() => null), // scripts/health.py
    getJSON("data/eth_extra.json").catch(() => null)]); // the Infozentrum's own counter, scripts/fetch_eth_extra.py
  state.trMeta = tr;
  Object.assign(state, { run: run?.at ? new Date(run.at) : null, health });
  const trOf = (id) => tr?.spaces?.[id];
  state.slot = fc.slot || 30;
  // today's measurements so far, unless the file is from yesterday (just after midnight)
  const measured = fc.generated && new Date(fc.generated).toDateString() === new Date().toDateString() ? fc.today || {} : {};
  const live = withExtra(new Map(avail.data.map((a) => [a.id, a.attributes])), extra);
  const uzhAt = uzh.generated && new Date(uzh.generated);
  state.spaces = spaces.data.map(({ attributes: a }) => {
    const l = live.get(a.roomGlobalIdentifier) || {};
    const ok = l.status && l.status !== "unknown" && l.occupancyPercentage != null;
    const features = a.features || [];
    return {
      kind: "space", uni: "eth", title: a.title, fc: fc.spaces[a.roomGlobalIdentifier], tr: trOf(a.roomGlobalIdentifier), today: measured[a.roomGlobalIdentifier], description: a.description, building: a.building,
      campus: campusOf(a.building), coord: BUILDINGS[a.building], seats: a.seats,
      link: a.locationPageUrl && ETH + a.locationPageUrl, img: a.image && ETH + a.image,
      has24h: !!a.has24HourAccess, hours: a.hours || [],
      features, keys: new Set(features.map((f) => f.key)),
      pct: ok ? l.occupancyPercentage : null, occupancy: l.occupancy, max: l.maxPeople, trend: ok ? l.trend : null,
      updated: ok && l.timestamp ? new Date(l.timestamp) : null,
    };
  }).concat(uzh.spaces.map((u) => ({
    ...u, kind: "space", uni: uniOf(u.building), campus: campusOf(u.building), coord: BUILDINGS[u.building], features: [], keys: new Set(),
    max: u.seats, updated: u.pct != null ? uzhAt : null, fc: fc.spaces[`uzh:${u.title}`], today: measured[`uzh:${u.title}`], tr: trOf(`uzh:${u.title}`),
  })));
  const times = state.spaces.map((s) => s.updated).filter(Boolean);
  state.updated = times.length ? new Date(Math.max(...times)) : null;
}

async function loadRooms() {
  const data = await getJSON("data/rooms.json");
  state.roomsAt = data.generated ? new Date(data.generated) : null;
  state.rooms = data.rooms.map((r) => ({
    ...r, kind: "room", uni: r.uni || "eth", title: roomTitle(r), campus: campusOf(r.building), coord: BUILDINGS[r.building],
    seats: Number(r.seats) || 0,
    link: r.uni !== "uzh" && `${ETH}/en/utils/location.html?${new URLSearchParams({ building: r.building, floor: r.floor, room: r.room })}`,
  }));
  state.roomFree = roomFreeShares(state.rooms);
}

// For the Trends tab's "best building": each room's free share of every hour 7:00–18:00, Monday to Friday, from the
// bookings of the next 7 days (each weekday's next date, today included). title → [Mon..Fri][12 hours] of 0–1.
function roomFreeShares(rooms) {
  const dates = [0, 1, 2, 3, 4].map((wd) => { const d = new Date(); d.setDate(d.getDate() + ((wd - todayWd() + 7) % 7)); d.setHours(12, 0, 0, 0); return d; });
  const out = new Map();
  for (const r of rooms) {
    out.set(r.title, dates.map((d) => {
      const booked = daySchedule(r.busy, d).filter((b) => b[2]);
      return Array.from({ length: 12 }, (_, i) => {
        const a = new Date(d); a.setHours(7 + i, 0, 0, 0);
        const b = new Date(a.getTime() + 3600e3);
        const busy = booked.reduce((m, [x, y]) => m + Math.max(0, Math.min(+y, +b) - Math.max(+x, +a)), 0);
        return 1 - Math.min(busy, 3600e3) / 3600e3;
      });
    }));
  }
  return out;
}

const ofUni = (x) => state.uni === "both" || x.uni === state.uni;
// The current tab's places at the chosen university, and the campuses they are on.
const mine = () => (state.tab === "rooms" ? state.rooms : state.spaces).filter(ofUni);
const campusesOf = (xs) => new Set(xs.map((x) => x.campus));

// UZH's sensors only say open (a count) or closed; the Zentralbibliothek has a count and hours: the hours decide.
const spaceOpen = (s, now) => s.closed ? { open: false } : s.uni === "uzh" && s.pct != null && !s.hours?.length ? { open: true } : openingStatus(s.hours, s.has24h, now);

// A space this full, or closed, doesn't count as a place to sit.
const FULL = 90;
// Somewhere you can sit right now (for rooms: at the chosen time).
const usable = (x) => x.kind === "room" ? x.status.free : x.open.open !== false && !(x.pct >= FULL);

// Favourites: a star on each card. With "Favourites first" on, favourites that have space go to the top:
// a library or lounge that is open and not 100% full (unknown occupancy counts as space), a room that isn't booked.
const favKey = (x) => `${x.kind === "room" ? "room" : "space"}:${x.title}`;
const isFav = (x) => state.favs.has(favKey(x));
const notHidden = (x) => !state.hidden.has(favKey(x));
const hasSpace = (x) => x.kind === "room" ? x.status.free : x.open.open !== false && !(x.pct >= 100);
const favsHere = () => [...state.favs].some((k) => k.startsWith(state.tab === "rooms" ? "room:" : "space:"));
const favStar = (x) => `<button type="button" class="fav" data-fav="${esc(favKey(x))}" aria-pressed="${isFav(x)}"
  aria-label="${isFav(x) ? "Remove from" : "Add to"} favourites" title="Favourite">${isFav(x) ? "★" : "☆"}</button>`;

// One tab's places at the chosen university, with open/free status, narrowed by the current tab's
// campus chips and the search (both apply to either kind). Other chips are per kind and left out.
function candidates(tab) {
  const now = new Date(), at = when(), here = campusesOf(mine());
  const campus = FILTERS[state.tab].filter((f) => isCampus(f) && here.has(f[1]) && state.on[state.tab].includes(f[0]));
  const q = state.q.trim().toLowerCase();
  return (tab === "spaces" ? state.spaces : state.rooms).filter(ofUni).filter(notHidden)
    .map((x) => tab === "spaces" ? { ...x, open: spaceOpen(x, now) } : { ...x, status: roomStatus(x.busy, at) })
    // Campus chips are alternatives (OR); a chip hidden by the uni switch doesn't count.
    .filter((x) => !campus.length || campus.some(([, , f]) => f(x)))
    .filter((x) => !q || [x.title, x.description, x.building].some((s) => s && s.toLowerCase().includes(q)))
    .map((x) => ({ ...x, dist: state.pos && x.coord ? distance(state.pos, x.coord) : null }));
}

// Spaces/rooms with distance attached, filtered and sorted for display.
function visible() {
  const items = sorted();
  if (!state.favFirst || !state.favs.size) return items;
  const top = items.filter((x) => isFav(x) && hasSpace(x));
  if (!top.length) return items;
  const rest = items.filter((x) => !top.includes(x));
  // the home-campus divider: after the favourites, before the first place on another campus
  const i = rest.findIndex((x) => x.campus !== state.home);
  return Object.assign([...top, ...rest], items.split && i > 0 ? { split: top.length + i } : {});
}

function sorted() {
  const at = when();
  // The Filters narrow down (AND).
  const items = candidates(state.tab).filter((x) => panelOk(state.tab, x, at));

  const byDist = (a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9);
  if (state.tab === "spaces" && state.emptiest) {
    // Emptiest first: closed last, then lowest %, places without a count after those with one; at the same %,
    // more free seats first, then the nearer one.
    const key = (x) => (x.open.open === false ? 1000 : 0) + (x.pct ?? 101);
    const free = (x) => x.pct == null ? -1 : (x.seats || 0) * (100 - x.pct);
    return items.sort((a, b) => key(a) - key(b) || free(b) - free(a) || byDist(a, b) || placeOrder(a, b));
  }
  if (state.tab === "spaces") {
    // Near me: closed last, then nearest building (a building's places share its point), then inside a
    // building the important places before small rooms and corridors. Otherwise: emptiest first.
    if (state.pos) items.sort((a, b) => (a.open.open === false) - (b.open.open === false) || byDist(a, b) || placeOrder(a, b));
    else items.sort((a, b) => ((a.pct ?? 101) + (a.open.open === false ? 1000 : 0)) - ((b.pct ?? 101) + (b.open.open === false ? 1000 : 0)));
  } else {
    const freeMins = (r) => (r.status.free ? (r.status.until - at) / 6e4 : -1);
    items.sort((a, b) => (b.status.free - a.status.free) || (state.pos ? byDist(a, b) : freeMins(b) - freeMins(a)));
  }
  if (!state.pos) return homeFirst(items);
  if (!isNow()) return items;

  // Near me: each building also shows up to 2 places of the other kind you can sit in now, after this tab's own.
  const other = state.tab === "spaces" ? "rooms" : "spaces", per = new Map();
  const extra = candidates(other).filter((x) => x.coord && usable(x))
    .sort(other === "rooms" ? (a, b) => b.status.until - a.status.until : placeOrder)
    .filter((x) => { const n = per.get(x.building) || 0; per.set(x.building, n + 1); return n < 2; });
  const last = (x) => x.kind === "space" ? x.open.open === false : !x.status.free; // this tab's unusable ones stay at the end
  // Inside a building, alternate: own #1, other #1, own #2, other #2, then the rest of its own (stable sort keeps their order).
  const slot = new Map(), seen = new Map();
  for (const [x, odd] of [...items.map((x) => [x, 0]), ...extra.map((x) => [x, 1])]) {
    const k = `${x.building}|${odd}`, i = seen.get(k) || 0;
    seen.set(k, i + 1); slot.set(x, i < 2 ? 2 * i + odd : 9);
  }
  return [...items, ...extra].sort((a, b) => last(a) - last(b) || byDist(a, b) || slot.get(a) - slot.get(b));
}

const MENSA_SORTS = [
  ["price", "Price: low–high", "Price: lowest first"],
  ["price_desc", "Price: high–low", "Price: highest first"],
  ["rating", "Rating: high–low", "Rating: highest first"],
  ["nearest", "Nearest", "Nearest first"],
];

// The filter row, the same on every tab: ★ (♥ on Mensa), the one quick toggle (Free now / Open now), sort,
// the campuses in a dropdown, and Filters: a panel with profiles, tag chips that cycle on each tap
// (only these → hide them → off), sliders, and a footer (Save / Delete with a profile on, else Clear filters).
function chipsHtml(here, tr) {
  if (state.tab === "mensa") return mensaChips(here);
  const chip = (k, l, pressed, attrs = "") => `<button class="chip" type="button" data-k="${k}" aria-pressed="${pressed}"${attrs}>${l}</button>`;
  const campuses = FILTERS[state.tab].filter((f) => isCampus(f) && here.has(f[1]));
  if (tr) return (favsHere() ? chip("fav", "★ Favourites only", state.tr.favOnly) : "") + (campuses.length > 1 ? ddHtml("campus", "Campus", campuses) : "");
  const rooms = state.tab === "rooms";
  // phones: just ★ (the label comes back on wider screens, .lbl in style.css)
  return (favsHere() ? chip("fav", `★<span class="lbl"> Favourites</span>`, state.favFirst, ` title="Favourites first" aria-label="Favourites first"`) : "")
    + (rooms ? `<button class="chip" type="button" data-quick="free" aria-pressed="${!!state.rf.free}">Free ${esc(whenLabel())}</button>`
      : `<button class="chip" type="button" data-quick="open" aria-pressed="${state.sf.open === 1}">Open now</button>` + chip("emptiest", "↓ Emptiest", state.emptiest))
    + (campuses.length > 1 ? ddHtml("campus", "Campus", campuses) : "")
    + panelHtml(state.tab);
}
// Mensa tab: ♥ only, sort dropdown (price low-high / high-low / rating / nearest), campus dropdown, Filters.
function mensaChips(here) {
  const m = state.mensa;
  const chip = (k, l, pressed, attrs = "") => `<button class="chip" type="button" data-k="${k}" aria-pressed="${pressed}"${attrs}>${l}</button>`;
  const activeSort = MENSA_SORTS.find(([k]) => k === m.sort) || MENSA_SORTS[0];
  const sortOpen = state.dd === "msort";
  const sortDd = `<div class="dd"><button class="chip ddbtn" type="button" data-dd="msort" aria-haspopup="true" aria-expanded="${sortOpen}" aria-pressed="false" title="Sort dishes">${esc(activeSort[1])}<span class="caret" aria-hidden="true">▾</span></button>${sortOpen
    ? `<div class="ddmenu" role="menu">${MENSA_SORTS.map(([k, , long]) =>
      `<button type="button" role="menuitemradio" data-msort="${k}" aria-checked="${activeSort[0] === k}"><span class="radio" aria-hidden="true"></span><span>${esc(long)}</span></button>`).join("")}</div>` : ""}</div>`;
  const campuses = FILTERS.mensa.filter((f) => isCampus(f) && here.has(f[1]));
  return chip("mfav", "♥", m.favOnly, ` title="Your ♥ dishes only" aria-label="Your favourite dishes only"`)
    + (m.one ? `<button class="chip" type="button" data-mone="" aria-pressed="true" title="Show every mensa">${esc(m.one)} ✕</button>` : "")
    + sortDd
    + (campuses.length > 1 ? ddHtml("campus", "Campus", campuses) : "")
    + panelHtml("mensa")
    + (m.view === "week" && state.menus?.dishes ? weekRow() : "");
}

// This week's day chips in the filter row (wider screens only: phones keep them above the list)
function weekRow() {
  const { week } = mensa.weekOf(state.menus, state.mensa, mensaCtx());
  return mensa.weekChips(week, week.includes(state.mensa.wday) ? state.mensa.wday : "all", "deskdays");
}
// ---- the Filters of each tab
const plainB = (b) => buildingLabel(b).replace(/<[^>]+>/g, "");
const triNext = (v) => ({ 0: 1, 1: -1, "-1": 0 })[mensa.tri(v)];
const stOf = (v) => (v === 1 ? "in" : v === -1 ? "out" : "");
// a chip that cycles: off → only these (green) → hide (red ✕) → off; two: just off ↔ on
const tchipHtml = (attrs, label, st, { dot = false, title = "", cls = "" } = {}) =>
  `<button type="button" class="tchip${cls ? ` ${cls}` : ""}" ${attrs} data-st="${stOf(st)}" aria-label="${esc(label)}: ${st === 1 ? "only these" : st === -1 ? "hidden" : "off"}"${title ? ` title="${esc(title)}"` : ""}>${
    st === -1 ? `<span class="xm" aria-hidden="true">✕</span>` : dot ? `<span class="dot" aria-hidden="true"></span>` : ""}${esc(label)}</button>`;
// only these / hide for one key of a set (buildings, mensas): any "only" wins, then the hidden ones go
const pickOut = (key, map) => { const v = map || {}, only = Object.keys(v).filter((k) => v[k] === 1); return only.length ? !only.includes(key) : v[key] === -1; };
const triOk = (v, has) => (v === 1 ? has : v === -1 ? !has : true);
// Seats: steps of the "at least" slider
const SEATS = [0, 10, 20, 30, 50, 75, 100, 150, 200, 300];
const DUR = [[0, "Any"], [1, "1 h+"], [2, "2 h+"], [3, "3 h+"], ["day", "All day"]];
const PANEL = {
  rooms: {
    tags: [["free", "Free", null, true], ["lecture", "Lecture hall", (r) => r.type === "lecture"], ["seminar", "Seminar room", (r) => r.type === "seminar"],
      ["flex", "Movable tables", (r) => !!r.flex]],
  },
  spaces: {
    tags: [["open", "Open now", (s) => s.open.open === true, true], ["live", "Live count", (s) => s.pct != null, true],
      ["calm", "Not noisy", (s) => !s.keys.has("um.laut")], ["sockets", "Many sockets", (s) => s.keys.has("aus.stromviel")],
      ["food", "Food nearby", (s) => s.keys.has("food.mensa") || s.keys.has("food.cafeteria")],
      ["group", "Group work", (s) => s.keys.has("work.coworking") || s.keys.has("work.gruppe")],
      ["wheel", "Wheelchair", (s) => s.keys.has("aus.rollstuhl")], ["h24", "24/7 with card", (s) => !!s.has24h]],
  },
};
const fOf = (tab) => (tab === "rooms" ? state.rf : state.sf);
// does a place pass its tab's Filters (at: the time the rooms tab looks at)
function panelOk(tab, x, at) {
  const f = fOf(tab);
  if (!f) return true;
  if (tab === "rooms") {
    const st = x.status;
    if ((f.free || f.dur) && !st.free) return false;
    if (f.dur === "day" ? st.next : f.dur && st.until - at < f.dur * 3600e3) return false;
  }
  for (const [k, , test] of PANEL[tab].tags) if (test && f[k] && !triOk(f[k], test(x))) return false;
  if (f.seats && !((x.seats || 0) >= f.seats)) return false;
  if (tab === "spaces" && f.full != null && x.pct != null && x.pct > f.full) return false;
  if (f.bx && pickOut(x.building, f.bx)) return false;
  return true;
}
const countF = (tab) => {
  const f = fOf(tab);
  return PANEL[tab].tags.filter(([k]) => f[k]).length + (f.dur ? 1 : 0) + (f.seats ? 1 : 0) + (f.full != null ? 1 : 0) + Object.values(f.bx || {}).filter(Boolean).length;
};
function setF(tab, change) {
  const f = { ...fOf(tab), ...change };
  for (const [k, v] of Object.entries(f)) if (v === 0 || v === "" || v == null || v === false) delete f[k];
  if (f.bx && !Object.keys(f.bx).length) delete f.bx;
  if (tab === "rooms") { state.rf = f; store.set("roomF", f); } else { state.sf = f; store.set("spaceF", f); }
}

// ---- profiles: saved filters per tab ({name, …the tab's filters}); the one on is state.prof[tab]. Changes only
// go into a profile with its Save button; turning a profile off brings back the filters from before (…Loose).
const PROF = {
  mensa: { list: "mProfiles", on: "mProfile", loose: "mLoose",
    get: () => ({ hide: state.mensaHide, meal: state.mensa.meal || null }),
    put: (p) => { state.mensaHide = structuredClone(p.hide || {}); state.mensa.meal = p.meal || null; store.set("mensaHide", state.mensaHide); },
    n: () => mensa.hideCount(state.mensaHide) + (state.mensa.meal ? 1 : 0) },
  rooms: { list: "rProfiles", on: "rProfile", loose: "rLoose", get: () => ({ f: state.rf }), put: (p) => { state.rf = structuredClone(p.f || {}); store.set("roomF", state.rf); }, n: () => countF("rooms") },
  spaces: { list: "sProfiles", on: "sProfile", loose: "sLoose", get: () => ({ f: state.sf }), put: (p) => { state.sf = structuredClone(p.f || {}); store.set("spaceF", state.sf); }, n: () => countF("spaces") },
};
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
const profiles = (tab) => store.get(PROF[tab].list, []);
const normP = (tab, o) => (tab === "mensa" ? { hide: o.hide || {}, meal: o.meal || null } : { f: o.f || {} });
const profDirty = (tab) => {
  const p = profiles(tab).find((x) => x.name === state.prof[tab]);
  return !!p && stable(normP(tab, p)) !== stable(normP(tab, PROF[tab].get()));
};
function useProfile(tab, name) {
  const P = PROF[tab], p = profiles(tab).find((x) => x.name === name);
  if (!p || state.prof[tab] === name) { // off
    P.put(store.get(P.loose, {})); state.prof[tab] = null;
  } else {
    if (!state.prof[tab]) store.set(P.loose, P.get());
    P.put(p); state.prof[tab] = name;
  }
  store.set(P.on, state.prof[tab]);
}
function newProfile(tab, name) {
  state.profNew = false;
  name = String(name || "").trim().slice(0, 24); if (!name) return;
  const P = PROF[tab];
  if (!state.prof[tab]) store.set(P.loose, {}); // turning it off later: no filters
  store.set(P.list, [...profiles(tab).filter((p) => p.name !== name), { name, ...structuredClone(P.get()) }]);
  state.prof[tab] = name; store.set(P.on, name);
  toast(`Saved “${name}”`);
}
function saveProfile(tab) {
  const name = state.prof[tab]; if (!name) return;
  store.set(PROF[tab].list, profiles(tab).map((p) => (p.name === name ? { name, ...structuredClone(PROF[tab].get()) } : p)));
  toast(`Saved “${name}”`);
}
function deleteProfile(tab) {
  const name = state.prof[tab]; if (!name) return;
  useProfile(tab, name); store.set(PROF[tab].list, profiles(tab).filter((p) => p.name !== name));
  toast(`Deleted “${name}”`);
}
function clearFilters(tab) {
  if (tab === "mensa") { state.mensaHide = {}; store.set("mensaHide", {}); state.mensa.meal = null; }
  else PROF[tab].put({});
}

// The panel: the dropdown button ("Filters · 2", or the profile's name), then profiles, the tab's own sections, the footer
function panelHtml(tab) {
  const open = state.dd === "more", prof = state.prof[tab], n = PROF[tab].n();
  const btn = `<button class="chip ddbtn" type="button" data-dd="more" aria-haspopup="true" aria-expanded="${open}" aria-pressed="${n > 0 || !!prof}">${esc(prof || "Filters")}${n ? ` · ${n}` : ""}<span class="caret" aria-hidden="true">▾</span></button>`;
  if (!open) return `<div class="dd">${btn}</div>`;
  const profs = profiles(tab);
  const head = profs.length || n || state.profNew ? `<p class="fh">Profiles</p>
    <div class="tchips">${profs.map((p) => `<button type="button" class="tchip pchip" data-prof="${esc(p.name)}" aria-pressed="${p.name === prof}">${esc(p.name)}</button>`).join("")}${
      n && !prof && !state.profNew ? `<button type="button" class="tchip padd" data-prof-new>+ Save as profile</button>` : ""}</div>
    ${state.profNew ? `<div class="fin fprof"><input type="text" data-prof-name maxlength="24" placeholder="Name, e.g. Veggie lunch" autocomplete="off"><button type="button" class="tchip pchip" data-prof-add aria-pressed="true">Save</button></div>` : ""}` : "";
  const body = tab === "mensa" ? mensaPanel() : placePanel(tab);
  const dirty = prof && profDirty(tab);
  const foot = prof ? `<div class="ffoot"><button type="button" class="fbtn save" data-prof-save${dirty ? "" : " disabled"}>${dirty ? "Save changes" : "Saved"}</button>
      <button type="button" class="fbtn del" data-prof-del>Delete</button></div>`
    : n ? `<div class="ffoot"><button type="button" class="fbtn" data-ddclear="more">Clear filters</button></div>` : "";
  return `<div class="dd">${btn}<div class="ddmenu mfilters" role="menu"><div class="fscroll">${head}${body}</div>${foot}</div></div>`;
}
const rangeHtml = (key, steps, i, label) => `<div class="fone"><span class="frangev">${label}</span>
  <input type="range" class="fslider" min="0" max="${steps - 1}" step="1" value="${i}" data-frange="${key}" aria-label="${key}" style="--p:${steps > 1 ? (i / (steps - 1)) * 100 : 0}%"></div>`;
const seatsL = (v) => (v ? `at least <b>${v}</b> seats` : "<b>any</b> number of seats");
const fullL = (v) => (v == null || v >= 100 ? "<b>any</b> occupancy" : `at most <b>${v}%</b> full`);
function placePanel(tab) {
  const f = fOf(tab), rooms = tab === "rooms";
  const tags = PANEL[tab].tags.map(([k, l, , two]) => tchipHtml(`data-ftri="${k}"${two ? " data-two" : ""}`, k === "free" ? `Free ${whenLabel()}` : l, f[k] || 0));
  // the buildings of this tab's places at the chosen university (all campuses), by campus
  const list = (rooms ? state.rooms : state.spaces).filter(ofUni);
  const picked = CAMPUS.filter(([k]) => state.on[tab].includes(k)).map(([, n]) => n);
  const bs = [...new Map(list.filter((x) => !picked.length || picked.includes(x.campus)).map((x) => [x.building, x.campus])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
  const byCampus = [...new Set(bs.map(([, c]) => c))].map((c) => [c, bs.filter(([, x]) => x === c)]);
  const max = Math.max(0, ...list.map((x) => x.seats || 0)), steps = SEATS.filter((v) => v < max);
  const si = Math.max(0, steps.indexOf(f.seats || 0));
  const when = rooms ? `<p class="fh">When</p><div class="fwhen">
      <select data-rday aria-label="Day">${dayOptions()}</select><select data-rtime aria-label="Time">${timeOptions()}</select></div>` : "";
  const dur = rooms ? `<p class="fh">Free for</p><div class="fseg" role="group" aria-label="Free for">${DUR.map(([v, l]) =>
    `<button type="button" data-fdur="${v}" aria-pressed="${(f.dur || 0) === v}">${l}</button>`).join("")}</div>` : "";
  return `${when}
    <p class="fh">${rooms ? "Room" : "Place"}</p><div class="tchips">${tags.join("")}</div>
    ${dur}
    <p class="fh">Seats</p>${rangeHtml("seats", steps.length, si, seatsL(f.seats || 0))}
    ${rooms ? "" : `<p class="fh">How full</p>${rangeHtml("full", 11, f.full == null ? 10 : f.full / 10, fullL(f.full))}`}
    ${bs.length > 1 ? `<p class="fh">Buildings</p>${byCampus.map(([c, xs]) => `${byCampus.length > 1 ? `<p class="fsub">${esc(campusLabel(c))}</p>` : ""}<div class="tchips">${
      xs.map(([b]) => tchipHtml(`data-fbx="${esc(b)}"`, b, f.bx?.[b] || 0, { title: `${plainB(b)} · ${c}` })).join("")}</div>`).join("")}` : ""}
    <p class="fnote">Tap: only these · again: hide · again: off</p>`;
}
// The Mensa tab's Filters: the meal; tags for vegan, vegetarian, the meats, soups, desserts, buffets and food trucks;
// the mensas; words to hide; a price range (two handles). Applies to Today, This week and My dishes.
function mensaPanel() {
  const h = state.mensaHide, m = state.mensa;
  // Filters → Mensas: this university's (ETH / UZH / Both), by campus
  const names = [...new Map(Object.values(state.menus?.mensas || {}).filter((x) => state.uni === "both" || x.uni === state.uni)
    .sort((a, b) => a.campus.localeCompare(b.campus) || a.name.localeCompare(b.name)).map((x) => [x.name, x])).keys()];
  const meals = [[null, m.view === "today" ? "Auto" : "Both"], ["lunch", "Lunch"], ["dinner", "Dinner"], ...(m.view === "today" ? [["both", "Both"]] : [])];
  const group = mensa.GROUPS[state.group].toLowerCase();
  const tchip = (k) => tchipHtml(`data-mtag="${k}"`, mensa.TAG_LABEL[k], mensa.tri(h[k]), { dot: mensa.DIET.includes(k), cls: `t-${k}` });
  const [bot, top] = mensa.priceRange(state.menus, state.group);
  const lo = h.min == null || h.min === "" ? bot : Math.min(Math.max(+h.min, bot), top), hi = h.max == null || h.max === "" ? top : Math.min(Math.max(+h.max, bot), top);
  const at = (v) => (top > bot ? (v - bot) / (top - bot) * 100 : 0);
  return `<p class="fh">Meal</p>
    <div class="fseg" role="group" aria-label="Meal">${meals.map(([v, l]) => `<button type="button" data-mmeal="${v || ""}" aria-pressed="${(m.meal || null) === v}">${l}</button>`).join("")}</div>
    <p class="fh">Food</p>
    <div class="tchips">${mensa.DIET.map(tchip).join("")}</div>
    <p class="fh">Dishes</p>
    <div class="tchips">${[...mensa.KIND, ...(showTrucks() ? ["trucks"] : [])].map(tchip).join("")}</div>
    ${names.length > 1 ? `<p class="fh">Mensas</p><div class="tchips">${names.map((name) => tchipHtml(`data-mmx="${esc(name)}"`, name, h.mx?.[name] || 0)).join("")}</div>` : ""}
    <p class="fnote">Tap: only these · again: hide · again: off</p>
    <label class="fin">Hide dishes with <input type="text" data-mhide-words value="${esc(h.words || "")}" placeholder="e.g. Tagessuppe, Curry" autocomplete="off"></label>
    <p class="fh">Price (CHF, ${esc(group)}s)</p>
    <p class="frangev"><span>${priceL(lo, "min")}</span><span>${priceL(hi, "max")}</span></p>
    <div class="frange" data-bot="${bot}" data-top="${top}" style="--a:${at(lo)}%;--b:${at(hi)}%">
      <input type="range" min="${bot}" max="${top}" step="0.5" value="${lo}" data-mrange="min" aria-label="Lowest price">
      <input type="range" min="${bot}" max="${top}" step="0.5" value="${hi}" data-mrange="max" aria-label="Highest price"></div>`;
}
const priceL = (v, end) => end === "min" ? `from <b>${v.toFixed(2)}</b>` : `to <b>${v.toFixed(2)}</b>`;
function setHide(change) {
  state.mensaHide = { ...state.mensaHide, ...change };
  for (const [k, v] of Object.entries(state.mensaHide)) if (v === false || v === 0 || v === "" || v == null) delete state.mensaHide[k];
  if (state.mensaHide.mx && !Object.keys(state.mensaHide.mx).length) delete state.mensaHide.mx;
  store.set("mensaHide", state.mensaHide);
}
function ddHtml(id, none, opts) {
  const on = state.on[state.tab], picked = opts.filter(([k]) => on.includes(k)), open = state.dd === id;
  const disp = (k, l) => isCampus([k, l]) ? campusLabel(l) : l;
  const btnContent = !picked.length ? esc(none)
    : picked.length === 1 ? `${isCampus(picked[0]) && picked[0][1] === state.home ? HOME_ICON : ""}<span>${isCampus(picked[0]) ? campusLabelHtml(picked[0][1]) : esc(picked[0][1])}</span>`
    : `${id === "campus" ? "Campuses" : "Filters"} · ${picked.length}`;
  return `<div class="dd"><button class="chip ddbtn" type="button" data-dd="${id}" aria-haspopup="true" aria-expanded="${open}" aria-pressed="${picked.length > 0}">${btnContent}<span class="caret" aria-hidden="true">▾</span></button>${open
    ? `<div class="ddmenu" role="menu">${opts.map(([k, l]) => {
      const homeMark = isCampus([k, l]) && l === state.home ? `<span class="home-mark" title="Home campus">${HOME_ICON}</span>` : "";
      return `<button type="button" role="menuitemcheckbox" data-k="${k}" aria-checked="${on.includes(k)}"><span class="box" aria-hidden="true"></span><span>${esc(disp(k, l))}</span>${homeMark}</button>`;
    }).join("")}${
      picked.length ? `<button type="button" class="ddclear" data-ddclear="${id}">${id === "campus" ? "All campuses" : "Clear filters"}</button>` : ""}</div>` : ""}</div>`;
}
// the campuses the chip row offers: the current tab's places (the Mensa tab: its mensas)
const hereNow = () => state.tab === "mensa" ? new Set(Object.values(state.menus?.mensas || {}).map((m) => m.campus)) : campusesOf(mine());

// keep an open menu on screen: it opens under its button, leftwards when there's no room on the right
function placeMenu() {
  const m = document.querySelector(".ddmenu"); if (!m) return;
  const r = m.getBoundingClientRect(), vw = document.documentElement.clientWidth, dd = m.parentElement.getBoundingClientRect();
  // under its button, moved left as far as needed to stay on screen (8 px from each edge)
  const left = Math.max(8, Math.min(dd.left, vw - r.width - 8));
  if (left !== r.left) m.style.left = `${left - dd.left}px`;
  if (m.classList.contains("mfilters")) m.style.maxHeight = `${Math.max(240, innerHeight - r.top - 12)}px`; // long: it scrolls
}
function closeMenu() { if (state.dd) { state.dd = null; state.profNew = false; $("#chips").innerHTML = chipsHtml(hereNow(), state.tab === "trends"); } }

// Home campus first (stable: each part keeps its order), when not sorting by distance. split: where the
// other campuses start, for a divider (only when both parts have places).
function homeFirst(items) {
  if (!state.home) return items;
  const mine = items.filter((x) => x.campus === state.home);
  if (!mine.length || mine.length === items.length) return items;
  return Object.assign([...mine, ...items.filter((x) => x.campus !== state.home)], { split: mine.length });
}

// "⇄ Compare" in a library card's links row: pick it for the compare window (the floating button bottom right opens it)
// Once picked: "Comparing" with a dot in the colour this place has in the compare window
const cmpBtn = (s) => {
  const i = [...state.cmp].indexOf(s.title);
  return `<button type="button" class="linkbtn cmpbtn" data-cmp="${esc(s.title)}" aria-pressed="${i >= 0}"
    title="${i >= 0 ? "Remove from" : "Add to"} compare">${i >= 0 ? `<i style="background:${trends.CMP_COLORS[i]}"></i>Comparing` : "⇄ Compare"}</button>`;
};
const CMP_MAX = 4;
function toggleCompare(t) {
  if (state.cmp.delete(t)) {} else if (state.cmp.size >= CMP_MAX) return toast(`Up to ${CMP_MAX} places at a time`, false);
  else { state.cmp.add(t); if (state.cmp.size === 1) toast("Pick one more with ⇄ to compare"); }
  store.set("compare", [...state.cmp]); STATS.act("compare_pick");
  render();
  if ($("#cmpdlg").open) state.cmp.size ? showCompare() : $("#cmpdlg").close();
}
function showCompare() {
  const chosen = [...state.cmp].map((t) => state.spaces.find((s) => s.title === t)).filter(Boolean);
  const dlg = $("#cmpdlg");
  dlg.querySelector(".body").innerHTML = chosen.length >= 2 ? trends.compareView(chosen, state.trMeta, state.tr)
    : `<p class="sub">Pick at least two libraries or lounges with ⇄ to compare them.</p>`;
  if (!dlg.open) { dlg.showModal(); dlg.focus(); STATS.act("compare_open"); }
}
// Hide a place everywhere (list, Trends, the map); undo in the message, or later in Settings → Hidden places
function hide(key, on = true) {
  if (on) state.hidden.add(key); else state.hidden.delete(key);
  store.set("hidden", [...state.hidden]);
  if (on) { state.cmp.delete(key.slice(key.indexOf(":") + 1)); store.set("compare", [...state.cmp]); }
  render();
}

// Nothing usable in the list: point to the other tab, if it has something now.
function hint(items) {
  if (!isNow() || items.some(usable)) return "";
  const goto = state.tab === "spaces" ? "rooms" : "spaces";
  const n = candidates(goto).filter(usable).length;
  if (!n) return "";
  const text = goto === "rooms"
    ? `Libraries and lounges here are full or closed. ${n} classroom${n > 1 ? "s are" : " is"} free now`
    : `No classroom is free here. ${n} librar${n > 1 ? "ies and lounges have" : "y or lounge has"} room now`;
  return `<p class="hint"><button type="button" data-goto="${goto}">${text} →</button></p>`;
}

// Distance, then floor plan and walking directions (data-how: counted by the stats).
// The card's last line: distance and (collapsed library cards) the feature tags on the left, the links on the right;
// the links move under them, still on the right, when the line is too narrow.
function linksRow(x, left = "") {
  const link = (how, href, text) =>
    `<a href="${esc(href)}" target="_blank" rel="noopener" data-how="${how}" data-title="${esc(x.title)}" data-building="${esc(x.building)}">${text}</a>`;
  const links = [
    x.coord && `<a href="map.html#${x.kind === "room" ? "rooms" : "spaces"}@${encodeURIComponent(x.building)}">Map</a>`,
    x.link && (x.uni === "uzh" ? link("info", x.link, "Info") : link("floorplan", x.link, "Floor plan")),
    x.coord && link("directions", `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${x.coord}`, "Directions"),
  ].filter(Boolean);
  if (x.kind === "space") links.push(cmpBtn(x));
  links.push(`<button type="button" class="linkbtn hidebtn" data-hide="${esc(favKey(x))}" title="Hide this place everywhere (Settings lists hidden places)">Hide</button>`);
  const dist = formatDistance(x.dist);
  return `<div class="row">${dist || left ? `<div class="rowleft">${dist ? `<span class="dist">${dist}</span>` : ""}${left}</div>` : ""}<span class="links">${links.join(" · ")}</span></div>`;
}

function hoursLine(s) {
  const o = s.open;
  const badge = o.mealNow ? `<b class="medium">Mensa until ${o.mealUntil}</b>`
    : o.open === true ? `<b class="low">Open now</b>` : o.open === false ? `<b class="high">Closed now</b>` : "";
  const main = s.has24h ? "24/7 with ETH card" : o.today ? `today ${o.today}` : esc(s.hours[0] || "");
  const withoutCard = s.has24h && o.today && (o.today === "Closed" ? "card access only today" : `without card today ${o.today}`);
  const mensa = o.mealText && !o.mealNow && `mensa ${o.mealText}`;
  return [badge, main, withoutCard, mensa].filter(Boolean).join(" · ");
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const todayWd = () => (new Date().getDay() + 6) % 7;
const slotOf = (d) => Math.floor((d.getHours() * 60 + d.getMinutes()) / state.slot);

// One weekday of the forecast: undefined while the space is closed, null when open without data (unknown hours keep everything).
function openSlots(s, wd) {
  const day = new Date(); day.setDate(day.getDate() + ((wd - todayWd() + 7) % 7));
  return s.fc.days[wd].map((v, i) => { day.setHours(0, i * state.slot, 0, 0); return openingStatus(s.hours, s.has24h, day).open === false ? undefined : v; });
}

// When a place usually gets full (FULL % or more) on a weekday: scripts/forecast.py's "full", from the same past days.
const minsOf = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
// On the card, for today: "Usually full by 9:40" until then, "Usually full until 16:10" while it usually is, unless the
// live count says otherwise (live wins: under 75% it isn't worth a warning).
function fullLine(s, now = new Date()) {
  const f = s.fc?.full?.[todayWd()];
  if (!f?.by || s.open?.open === false) return "";
  const m = now.getHours() * 60 + now.getMinutes();
  if (m < minsOf(f.by)) return `<p class="sub fullby"><b class="high">Usually full by ${f.by}</b>${f.until ? `, space again from ${f.until}` : ""}</p>`;
  if (s.pct != null && s.pct < 75) return "";
  if (f.until && m < minsOf(f.until)) return `<p class="sub fullby"><b class="high">Usually full until ${f.until}</b></p>`;
  return f.until ? "" : `<p class="sub fullby"><b class="high">Usually full until closing</b></p>`;
}
// In Popular times, for the chosen weekday.
function fullDay(f, wd) {
  const day = WEEKDAYS[wd], e = f.full?.[wd];
  if (!e || e.of < 3) return "";
  const share = `${e.days} of the last ${e.of} ${f.basis[wd] === "weekday" ? `${day}s` : "days"}`;
  if (e.by) return `<p class="sub"><b class="high">Usually full by ${e.by}</b>${e.until ? ` until ${e.until}` : " until closing"} (full on ${share}).</p>`;
  return `<p class="sub">${e.days ? `Full on ${share}` : `Not full on any of the last ${e.of} ${f.basis[wd] === "weekday" ? `${day}s` : "days"}`}: usually space all day.</p>`;
}

// Predicted occupancy over one weekday (scripts/forecast.py), as bars per half hour; today also lists the next hours.
function forecast(s) {
  const f = s.fc, wd = state.fday.get(s.title) ?? todayWd();
  const chips = WEEKDAYS.map((d, i) => `<button type="button" class="chip" data-fday="${i}" aria-pressed="${i === wd}">${d.slice(0, 3)}</button>`).join("");
  const head = `<h3>Popular times</h3><div class="fc-days">${chips}</div>`;
  if (!f) return `<div class="fc">${head}<p class="sub">No forecast yet: it starts after a day of measurements.</p></div>`;
  const vals = openSlots(s, wd), nowSlot = wd === todayWd() ? slotOf(new Date()) : -1;
  // Today up to now: the measured level (live for the current half hour) in front of the usual one.
  const seen = (i) => i > nowSlot || vals[i] === undefined ? null : i === nowSlot && s.pct != null ? s.pct : s.today?.[i] ?? null;
  // The axis covers today's measurements too, even where there is no usual level yet.
  const have = vals.flatMap((v, i) => (v == null && seen(i) == null ? [] : [i]));
  if (!have.length) return `<div class="fc">${head}<p class="sub">No measurements on a ${WEEKDAYS[wd]} yet (or it's closed then).</p></div>`;
  const at = (i) => { const m = i * state.slot; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
  const first = have[0], last = have[have.length - 1] + 1;
  const bars = vals.slice(first, last).map((v, k) => {
    const i = first + k, m = seen(i), h = (x) => `height:${Math.max(x ?? 0, 2)}%`;
    const tip = `${at(i)}: ${m != null ? `${m}%, usually ` : ""}${v == null ? "no data" : `${v}%`}`;
    const today = m == null ? "" : `<i class="${i === nowSlot ? occupancyLevel(m) : "today"}" style="${h(m)}"></i>`;
    return `<span title="${tip}"><i class="usual" style="${h(v)}"></i>${today}</span>`;
  }).join("");
  const ticks = Array.from({ length: 5 }, (_, k) => `<span>${at(Math.round(first + ((last - first) * k) / 4))}</span>`).join("");
  const perHour = 60 / state.slot, next = nowSlot < 0 ? [] : [1, 2, 3, 4].map((h) => nowSlot + h * perHour).filter((i) => vals[i] != null);
  const live = nowSlot >= 0 && vsUsual(s.pct, vals[nowSlot]);
  const n = f.n[wd], weekend = wd >= 5;
  const basis = `${n} ${f.basis[wd] === "weekday" ? WEEKDAYS[wd] : weekend ? "weekend day" : "weekday"}${n > 1 ? "s" : ""}`;
  return `<div class="fc">${head}
    ${live ? `<p class="sub"><b class="${occupancyLevel(s.pct)}">Live: ${s.pct}%, ${live}</b> (usually ${vals[nowSlot]}%)</p>` : ""}
    ${next.length ? `<p class="sub">Next hours: ${next.map((i) => `${at(i)} <b class="${occupancyLevel(vals[i])}">${vals[i]}%</b>`).join(" · ")}</p>` : ""}
    ${fullDay(f, wd)}
    <div class="fc-bars" role="img" aria-label="Predicted occupancy on ${WEEKDAYS[wd]}s from ${at(first)} to ${at(last)}">${bars}</div>
    <div class="ticks">${ticks}</div>
    <p class="sub">Usual level from the last ${basis}${nowSlot >= 0 ? ", today so far in dark blue" : ""}.</p>
  </div>`;
}

// ---- Still space when I get there? With "Near me" on: the live level now, moved by how the usual level changes
// between now and when you arrive (the forecast's half hours), for the walk there. arrival(s) → {walk, pct} or null.
function arrival(s) {
  if (!state.pos || !isNow() || s.pct == null || !s.fc || s.dist == null || s.open.open === false) return null;
  const walk = walkMinutes(s.dist);
  if (walk < 3 || walk > 45) return null; // next door: the live number says it; far away: too uncertain
  const now = new Date(), then = new Date(now.getTime() + walk * 6e4);
  if (then.getDate() !== now.getDate()) return null;
  const vals = openSlots(s, todayWd()), u0 = vals[slotOf(now)], u1 = vals[slotOf(then)];
  if (u0 == null || u1 == null) return null; // no usual level, or closed by then
  return { walk, pct: Math.max(0, Math.min(100, Math.round(s.pct + (u1 - u0)))) };
}
// For places likely full on arrival: the nearest other one likely to have room (≤ 70%), not much farther away
function alternatives(items) {
  const fine = items.filter((x) => x.kind === "space" && x.arr && x.arr.pct <= 70);
  for (const x of items) {
    if (x.kind !== "space" || !x.arr || x.arr.pct < 90) continue;
    const alt = fine.filter((y) => y.dist <= x.dist + 600).sort((a, b) => a.dist - b.dist)[0];
    if (alt) x.alt = alt;
  }
}
function arrivalLine(s) {
  const a = s.arr;
  if (!a) return "";
  const lvl = occupancyLevel(a.pct), full = a.pct >= 90;
  const alt = full && s.alt ? ` Try <button type="button" class="linkbtn" data-goto-space="${esc(s.alt.title)}">${esc(s.alt.title)}</button> instead (${walkMinutes(s.alt.dist)} min, ~${s.alt.arr.pct}% then).` : "";
  return `<p class="sub arrive">${full ? "⚠ Likely full" : "When you get there"} (${a.walk} min): about <b class="${lvl}">${a.pct}%</b>${a.pct - s.pct >= 5 ? " (filling up)" : s.pct - a.pct >= 5 ? " (emptying)" : ""}.${alt}</p>`;
}

function spaceDetails(s, id) {
  return `<div class="more" id="${id}">
    ${s.hours.length ? `<p class="sub">${s.hours.map(esc).join("<br>")}</p>` : ""}
    ${s.features.length ? `<div class="feats">${s.features.map((f) => `<span class="feat">${esc(f.label.replace(" | ", ": "))}</span>`).join("")}</div>` : ""}
    ${s.pct != null || s.fc ? forecast(s) : ""}
  </div>`;
}

function spaceCard(s) {
  const lvl = occupancyLevel(s.pct);
  const trend = s.trend?.startsWith("incr") ? " ↑" : s.trend?.startsWith("decr") ? " ↓" : "";
  const feats = s.features.filter((f) => ["aus.stromviel", "um.ruhig", "um.laut", "food.mensa", "food.cafeteria", "work.gruppe", "aus.fenster"].includes(f.key));
  const usual = vsUsual(s.pct, s.fc && openSlots(s, todayWd())[slotOf(new Date())]);
  const open = state.openSpaces.has(s.title), id = `more-${s.title.replace(/\W+/g, "-")}`;
  return `<article class="card ${s.img ? "has-img" : ""}" data-space="${esc(s.title)}">
    ${s.img ? `<img class="thumb" src="${esc(s.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}
    <div>
      <h2 class="title">${favStar(s)}<button type="button" class="expand" aria-expanded="${open}" aria-controls="${id}">${esc(s.title)}</button></h2>
      <p class="sub">${esc(s.description)}${s.description ? " · " : ""}${bnamePrefix(s.building)}${esc(s.campus)}${s.seats ? ` · ${s.seats} seats` : ""}</p>
      <p class="sub hours">${hoursLine(s)}</p>
      ${fullLine(s)}
      ${arrivalLine(s)}
    </div>
    <div class="side ${lvl}">
      ${s.pct == null
        ? `<div class="big unknown">?<small>unknown how busy</small></div>`
        : `<div class="big">${s.pct}%${trend}<small>${s.occupancy != null ? `${s.occupancy} / ${s.max ?? "?"} people` : "approx."}</small>${usual ? `<small class="vs">${usual}</small>` : ""}${s.updated ? `<small>counted ${stamp(s.updated)}</small>` : ""}</div>`}
    </div>
    ${s.pct == null ? "" : `<div class="meter ${lvl}" role="img" aria-label="${s.pct}% full"><i style="width:${s.pct}%"></i></div>`}
    ${open ? spaceDetails(s, id) : ""}
    ${linksRow(s, !open && feats.length ? `<div class="feats">${feats.map((f) => `<span class="feat">${esc(f.label.replace(" | ", ": "))}</span>`).join("")}</div>` : "")}
  </article>`;
}

function roomCard(r) {
  const at = when();
  const st = r.status;
  const [label, sub, lvl] = st.closed ? ["Closed", "outside 07–21", "unknown"]
    : st.free ? [`until ${hhmm(st.until)}`, isNow() ? "free" : "free then", "low"]
    : st.nextFree ? [`from ${hhmm(st.nextFree)}`, "busy, free", "high"]
    : ["Busy", "rest of day", "high"];
  // Nearest-first can put a room on top that gets booked minutes after you walk in: say so before you leave.
  const walk = isNow() && r.dist != null ? walkMinutes(r.dist) : 0;
  const left = shortStay(st, at, walk);
  const until = st.next ? `Booked at ${hhmm(st.next)}` : "Closes at 21:00";
  const warn = left == null ? ""
    : `<p class="sub warn">⚠ ${until}, ${left <= 0 ? "before you get there" : walk ? `${left} min after you arrive` : `only ${left} min free`}</p>`;
  const nowFrac = (at.getHours() + at.getMinutes() / 60 - 7) / 14;
  const open = state.opened.has(r.title), id = `sched-${r.title.replace(/\W+/g, "-")}`;
  const sched = open ? `<ol class="sched" id="${id}">${daySchedule(r.busy, at).map(([a, b, booked]) =>
    `<li class="${booked ? "booked" : "free"}${a <= at && at < b ? " at" : ""}"><span>${hhmm(a)}–${hhmm(b)}</span><span>${booked ? "Booked" : "Free"}${a <= at && at < b ? ` <small>← ${isNow() ? "now" : hhmm(at)}</small>` : ""}</span></li>`).join("")}</ol>` : "";
  return `<article class="card room" data-room="${esc(r.title)}">
    <div>
      <h2 class="title">${favStar(r)}<button type="button" class="expand" aria-expanded="${open}" aria-controls="${id}">${esc(r.title)}</button></h2>
      <p class="sub">${bnamePrefix(r.building)}${esc(r.campus)}${r.seats ? ` · ${r.seats} seats` : ""}</p>
      ${warn}
    </div>
    <div class="side ${lvl}"><div class="big"><small>${sub}</small>${label}</div></div>
    <div class="timeline" role="img" aria-label="Bookings that day, 07:00 to 21:00">
      ${dayTimeline(r.busy, at).map(([a, b]) => `<i style="left:${a * 100}%;width:${(b - a) * 100}%"></i>`).join("")}
      ${nowFrac > 0 && nowFrac < 1 ? `<b style="left:${nowFrac * 100}%"></b>` : ""}
    </div>
    <div class="ticks"><span>07</span><span>10</span><span>13</span><span>16</span><span>19</span><span>21</span></div>
    ${sched}
    ${linksRow(r)}
  </article>`;
}

// ---- "Your rooms this week" (Trends tab): the free times of your favourite classrooms over the next 7 days,
// from the same bookings as the list (07–21; "free" means not booked). Off in Settings → Extras.
function roomWeek() {
  if (!store.get("timetable", true)) return "";
  const mine = state.rooms.filter((r) => ofUni(r) && isFav(r) && notHidden(r));
  if (!mine.length) return "";
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); d.setHours(12, 0, 0, 0); return d; });
  const nowFrac = (() => { const n = new Date(); return (n.getHours() + n.getMinutes() / 60 - 7) / 14; })();
  const rooms = mine.map((r, ri) => {
    const rows = days.map((d, i) => {
      const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
      if (d.getDay() === 0 || d.getDay() === 6) return `<li class="we"><span class="d">${label}</span><span class="free">Weekend: closed</span></li>`;
      const blocks = daySchedule(r.busy, d);
      const free = blocks.filter(([a, b, booked]) => !booked && b - a >= 30 * 6e4 && (i > 0 || b > new Date()));
      const text = !blocks.some((b) => b[2]) ? "free all day"
        : free.length ? `free ${free.map(([a, b]) => `${hhmm(i === 0 && a < new Date() ? new Date() : a)}–${hhmm(b)}`).join(", ")}`
        : i === 0 ? "no more free time today" : "booked all day";
      const bar = dayTimeline(r.busy, d).map(([a, b]) => `<i style="left:${a * 100}%;width:${(b - a) * 100}%"></i>`).join("")
        + (i === 0 && nowFrac > 0 && nowFrac < 1 ? `<b style="left:${nowFrac * 100}%"></b>` : "");
      return `<li><span class="d">${label}</span><span class="timeline tt-bar" aria-hidden="true">${bar}</span><span class="free">${text}</span></li>`;
    }).join("");
    return `<details class="ttroom"${ri === 0 || mine.length <= 2 ? " open" : ""}><summary><span class="star-on">★</span> ${esc(r.title)}
      <small>${esc(r.campus)}${r.seats ? ` · ${r.seats} seats` : ""}</small></summary><ul class="tt">${rows}</ul></details>`;
  }).join("");
  return `<section class="trcard tt-card" aria-label="Your rooms this week"><div class="trtitle"><h2>Your rooms this week</h2>
    <span class="sub">free times 07–21, from the bookings</span></div>${rooms}</section>`;
}

// ---- "Most free classrooms this week" (Trends tab): the 3 rooms free the biggest share of 7:00–18:00, Monday to
// Friday, from the bookings of the coming 7 days (with the uni switch, campus chips and search applied)
function topRooms() {
  if (!state.roomFree) return "";
  const rated = candidates("rooms").map((r) => {
    const f = state.roomFree.get(r.title);
    if (!f) return null;
    const days = f.map((d) => d.reduce((a, b) => a + b, 0) / d.length);
    return { r, share: days.reduce((a, b) => a + b, 0) / days.length, allDay: days.flatMap((v, i) => (v >= 0.95 ? [i] : [])) };
  }).filter(Boolean).sort((a, b) => b.share - a.share || (b.r.seats || 0) - (a.r.seats || 0)).slice(0, 3);
  if (!rated.length) return "";
  const DAY3 = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  const rows = rated.map(({ r, share, allDay }, i) => `<li><span class="rank">${i + 1}</span>
    <div class="n"><h3 class="title">${favStar(r)}${esc(r.title)}</h3>
      <p class="sub">${bnamePrefix(r.building)}${esc(r.campus)}${r.seats ? ` · ${r.seats} seats` : ""} · <a href="map.html#rooms@${encodeURIComponent(r.building)}">Map</a>
        · <button type="button" class="linkbtn hidebtn" data-hide="room:${esc(r.title)}">Hide</button></p>
      <p class="sub">${allDay.length === 5 ? "free all week, 7:00–18:00" : allDay.length ? `free all day on ${allDay.map((d) => DAY3[d]).join(", ")}` : "free between bookings"}</p></div>
    <b class="low">${Math.round(share * 100)}%</b></li>`).join("");
  return `<section class="trcard toprooms" aria-label="Most free classrooms this week"><div class="trtitle"><h2>Most free classrooms this week</h2>
    <span class="at">share of 7:00–18:00 free</span></div><ol>${rows}</ol>
    <p class="sub">From the bookings, Monday to Friday. “Free” means not booked, not empty. ☆ adds one to “Your rooms this week”.</p></section>`;
}

// "This week" (site/trends.js weekly): a pop-up on the first visit of each week, from Monday on, once there is
// enough data. Settings → Extras turns it off. ?preview in the address shows it now, with whatever data there is.
const weekId = () => { const d = new Date(); d.setDate(d.getDate() - todayWd()); return d.toDateString(); };
const PREVIEW = new URLSearchParams(location.search).has("preview");
function showWeek({ force = false } = {}) {
  if (!force && (!store.get("digest", true) || store.get("weekSeen", "") === weekId())) return;
  const body = trends.weekly(state.spaces.filter(ofUni).filter(notHidden), state.trMeta, { home: state.home, minDays: force ? 1 : undefined });
  const dlg = $("#week");
  if (!body || dlg.open || document.querySelector("dialog[open]")) return;
  dlg.querySelector(".body").innerHTML = body;
  dlg.showModal(); dlg.focus(); // the window, not its first button (no focus ring on ×)
  if (!force) store.set("weekSeen", weekId());
  STATS.act("week_open");
}

function render() {
  for (const b of document.querySelectorAll("[role=tab]")) b.setAttribute("aria-selected", b.dataset.tab === state.tab);
  $("#list").setAttribute("aria-labelledby", `tab-${state.tab}`);
  for (const b of document.querySelectorAll("[data-uni]")) b.setAttribute("aria-pressed", b.dataset.uni === state.uni);
  const here = hereNow();
  const tr = state.tab === "trends";
  $("#chips").innerHTML = chipsHtml(here, tr);
  placeMenu();
  $("#maplink").href = `map.html#${tr ? "spaces" : state.tab}`; // the map opens on the same tab
  if (state.tab === "mensa") { $("#list").classList.remove("two"); return renderMensa(); }
  $("#list").classList.toggle("two", !tr); // two columns of cards on wide screens (style.css)
  const items = tr ? [] : visible();
  if (state.pos && isNow()) { for (const x of items) if (x.kind === "space") x.arr = arrival(x); alternatives(items); }
  const trPlaces = tr ? candidates("spaces").filter((s) => !state.tr.favOnly || isFav(s)) : [];
  $("#list").innerHTML = tr ? trends.view(trPlaces, state.trMeta, state.tr, { rooms: candidates("rooms"),
      roomFree: state.roomFree && ((r) => state.roomFree.get(r.title)), roomsCard: roomWeek(), topRooms: topRooms(),
      home: state.home, minDays: PREVIEW ? 1 : undefined })
    : hint(items) + (items.length
    ? items.map((x, i) => (i === items.split ? `<p class="divider">Other campuses</p>` : "") + (x.kind === "room" ? roomCard(x) : spaceCard(x))).join("")
      + (items.some((x) => x.kind === "room") ? `<p class="note">“Free” means no class is booked, not that the room is empty.</p>` : "")
    : `<p class="empty">${state.tab === "rooms" && state.rf.free
      ? `No teaching room is free ${whenLabel()}. They're closed on weekends and evenings.<br>Pick another day or time in Filters, or turn off “Free”.`
      : "Nothing matches. Try removing a filter."}</p>`);
  $("#list").setAttribute("aria-busy", "false");
  // the floating Compare button: once a library is picked with ⇄
  const fab = $("#cmpFab"), n = [...state.cmp].filter((t) => state.spaces.some((x) => x.title === t)).length;
  fab.hidden = !n;
  fab.innerHTML = `<span aria-hidden="true">⇄</span> Compare <b>${n}</b>`;
  fab.classList.toggle("ready", n >= 2);
  // Sync on the "updated" line: once you have favourites (or sync is on); opens the sync window
  const badge = $("#syncBadge"), on = sync.syncOn();
  badge.hidden = !(sync.SYNC_URL && (state.favs.size || on));
  // A drawn cloud instead of the "☁" character: the character sits too high in most fonts
  badge.innerHTML = '<svg class="cloud" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.99 5.99 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"/></svg>' + (on ? "Synced" : "Sync");
  badge.classList.toggle("synced", on);
  requestAnimationFrame(fitBadge);
  // Sync hint: once you have a favourite, until sync is set up or you close it (then: footer link only)
  $("#syncHint").hidden = !(sync.SYNC_URL && !sync.syncOn() && state.favs.size && store.get("syncHint", "") !== "no");
  healthHtml();
  $("#updated").textContent = tr ? trends.updatedText(state.trMeta, state.tr) : state.tab === "spaces"
    ? (state.updated ? `Live occupancy · updated ${hhmm(state.updated)}` : "Live occupancy")
    : `Room bookings${state.roomsAt ? ` · checked ${stamp(state.roomsAt)}` : ""} · ${state.rooms.filter(ofUni).filter((r) => roomStatus(r.busy, when()).free).length} free ${whenLabel()}`;
}

// ---- Mensa tab (site/mensa.js)
let menusLoading = null;
function loadMenus() {
  menusLoading ||= Promise.all([getJSON("data/menus.json"), getJSON("data/menu_history.json").catch(() => ({})),
    getJSON("data/foodtrucks.json").catch(() => null)])
    .then(([m, h, t]) => { state.menus = m; state.menuHist = h; state.trucks = t || state.trucks; })
    .catch((e) => { console.warn(e); state.menus = state.menus || { dishes: [], mensas: {} }; })
    .finally(() => { menusLoading = null; if (state.tab === "mensa") render(); });
  return menusLoading;
}
// Settings → Mensa → "Show food trucks" (off by default)
const showTrucks = () => store.get("showTrucks", false);
function mensaCtx() {
  const on = state.on.mensa, here = hereNow();
  return { group: state.group, pos: state.pos, home: state.home, uni: state.uni, history: state.menuHist || {}, trucks: showTrucks() ? state.trucks : null,
    campuses: CAMPUS.filter(([k, n]) => on.includes(k) && here.has(n)).map(([, n]) => n),
    hide: state.mensaHide, q: state.q.trim().toLowerCase(), one: state.mensa.one || null, occ: mensaOcc() };
}
// How full the mensas that ETH counts are now (mensa.MENSA_SPACE), and the quietest half hour left in today's lunch
// hours from the usual levels (scripts/forecast.py): {name: {pct, best: "13:15", bestPct}}
function mensaOcc() {
  const out = {}, now = new Date(), wd = todayWd(), n = now.getHours() * 60 + now.getMinutes();
  for (const [name, title] of Object.entries(mensa.MENSA_SPACE)) {
    const s = state.spaces?.find((x) => x.title === title), m = Object.values(state.menus?.mensas || {}).find((x) => x.name === name);
    if (!s) continue;
    const e = { pct: s.pct ?? null };
    const h = String(mensa.hoursToday(m) || "").match(/(\d{1,2}):(\d{2})\D+(\d{1,2}):(\d{2})/), vals = s.fc?.days?.[wd];
    if (h && vals) {
      const from = Math.max(+h[1] * 60 + +h[2], n - (n % state.slot)), to = +h[3] * 60 + +h[4];
      let best = null;
      for (let t = from; t < to; t += state.slot) { const v = vals[Math.floor(t / state.slot)]; if (v != null && (best == null || v < best[1])) best = [t, v]; }
      if (best) Object.assign(e, { best: `${Math.floor(best[0] / 60)}:${String(best[0] % 60).padStart(2, "0")}`, bestPct: best[1] });
    }
    out[name] = e;
  }
  return out;
}
function renderMensa() {
  if (!state.menus) loadMenus();
  $("#list").innerHTML = mensa.view(state.menus, state.mensa, mensaCtx());
  $("#list").setAttribute("aria-busy", "false");
  $("#cmpFab").hidden = true;
  const g = state.menus?.generated && new Date(state.menus.generated);
  $("#updated").textContent = `Mensa menus${g ? ` · checked ${stamp(g)}` : ""}`;
  healthHtml();
}
function openTruck(id) {
  const v = mensa.findTruck(state.trucks, id); if (!v) return;
  const dlg = $("#dishdlg");
  dlg.dataset.dish = "";
  dlg.querySelector(".body").innerHTML = mensa.truckHtml(v, state.trucks, mensaCtx());
  if (!dlg.open) { dlg.showModal(); dlg.focus(); STATS.act("truck_open"); }
}
function openDish(id) {
  const d = mensa.findDish(state.menus, id); if (!d) return;
  const dlg = $("#dishdlg");
  dlg.dataset.dish = id;
  dlg.querySelector(".body").innerHTML = mensa.dishHtml(d, state.menus, mensaCtx());
  if (!dlg.open) { dlg.showModal(); dlg.focus(); STATS.act("dish_open"); }
}
// A mensa's name (blue, on a dish): its building on the map, or all its dishes today
function openMensaChoice(name) {
  const m = Object.values(state.menus?.mensas || {}).find((x) => x.name === name); if (!m) return;
  const dlg = $("#choicedlg"), onMap = m.building && BUILDINGS[m.building];
  dlg.dataset.name = name;
  dlg.querySelector(".body").innerHTML = `<p class="scopekick">${esc([m.uni?.toUpperCase(), campusLabel(m.campus), m.building].filter(Boolean).join(" · "))}</p>
    <h2 id="choiceTitle">${esc(name)}</h2>
    <div class="scopebtns">
      <button type="button" class="scopebtn go" data-mgo="one"><span class="scopeic">${FORK_IC}</span><span><b>All dishes here</b><small>Today’s menu of ${esc(name)} only</small></span></button>
      ${onMap ? `<a class="scopebtn go" href="map.html#mensa@${esc(encodeURIComponent(m.building))}" data-mgo="map"><span class="scopeic">${PIN_IC}</span><span><b>Show on the map</b><small>${esc(m.building)} · ${esc(todayHours(name))}${mensa.MENSA_SPACE[name] ? " · how full it is" : ""}</small></span></a>` : ""}
    </div>`;
  if (!dlg.open) dlg.showModal();
  dlg.querySelector(".scopebtn")?.focus();
}
// "today 11:15–14:00" (lunch and dinner), or "closed today"
const todayHours = (name) => {
  const hs = Object.values(state.menus?.mensas || {}).filter((x) => x.name === name).map((x) => mensa.hoursToday(x)).filter(Boolean);
  return hs.length ? `today ${hs.join(", ")}` : "closed today";
};
const FORK_IC = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 21V3c-2.2 0-4 2.5-4 6v5h4"/></svg>`;
const PIN_IC = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>`;
function setupChoice() {
  const dlg = $("#choicedlg");
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    const g = e.target.closest("[data-mgo]"); if (!g) return;
    STATS.act(`mensa_${g.dataset.mgo}`);
    if (g.dataset.mgo !== "one") return; // the map: the link goes there
    dlg.close(); $("#dishdlg").open && $("#dishdlg").close();
    Object.assign(state.mensa, { one: dlg.dataset.name, view: "today", day: null }); state.tab = "mensa";
    render(); scrollTo(0, 0);
  });
}
// ♥ or a star: ask whether it's for this dish only at this mensa, or at every mensa (mensa.scopeHtml)
function openScope(id, field, value) {
  const d = mensa.findDish(state.menus, id); if (!d) return;
  const dlg = $("#scopedlg");
  Object.assign(dlg.dataset, { dish: id, field, value: String(value ?? "") });
  dlg.querySelector(".body").innerHTML = mensa.scopeHtml(d, state.menus, field, value);
  if (!dlg.open) dlg.showModal();
  dlg.querySelector("[aria-pressed=true]")?.focus();
}
function setupScope() {
  const dlg = $("#scopedlg");
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    const b = e.target.closest("[data-scope]"); if (!b) return;
    const d = mensa.findDish(state.menus, dlg.dataset.dish || ""); if (!d) return dlg.close();
    const field = dlg.dataset.field, scope = b.dataset.scope, at = state.menus.mensas[d.m]?.name;
    const value = scope === "remove" ? null : field === "fav" ? true : +dlg.dataset.value;
    mensa.setFor(d, state.menus, field, value, scope);
    STATS.act(field === "fav" ? "dish_fav" : "dish_rate");
    toast(!value ? (field === "fav" ? "♥ removed" : "Rating removed")
      : `${field === "fav" ? "♥" : "Rated"} ${scope === "here" ? `only at ${at}` : "at every mensa"}`);
    dlg.close();
    if ($("#dishdlg").open && $("#dishdlg").dataset.dish) openDish($("#dishdlg").dataset.dish);
    render();
  });
}
function setupDish() {
  const dlg = $("#dishdlg");
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    const d = mensa.findDish(state.menus, dlg.dataset.dish || ""); if (!d) return;
    const ml = e.target.closest("[data-mlink]");
    if (ml) return openMensaChoice(ml.dataset.mlink);
    const r = e.target.closest("[data-drate]"), f = e.target.closest("[data-dfav]"), sp = e.target.closest("[data-split]");
    if (r) return openScope(dlg.dataset.dish, "r", +r.dataset.drate);
    if (f) return openScope(dlg.dataset.dish, "fav");
    if (sp) { mensa.notSame(d.key, sp.dataset.split); toast("Counted as a different dish from now on"); }
    else return;
    openDish(dlg.dataset.dish); render();
  });
  // a photo that doesn't load: the plain tile instead of a broken image
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (t instanceof HTMLImageElement && t.classList.contains("dishimg")) {
      if (t.matches(".tlogo, .tlogo2, .tphotos img")) return t.remove(); // a food truck's logo or extra photo: just leave it out
      const cls = [...t.classList].filter((c) => c !== "dishimg").join(" ");
      t.outerHTML = mensa.noPhoto(cls, !!t.closest("[data-truck], .truckhero"));
    }
  }, true);
}

// For updates nobody asked for (the 60 s refresh, a GPS fix, a sync from another device): wait while a time
// picker in the list is open, or the phone's picker would lose its <select> and the choice with it.
function renderQuietly() {
  const a = document.activeElement;
  if ((a?.tagName === "SELECT" && $("#list").contains(a)) || (/^(SELECT|INPUT)$/.test(a?.tagName) && $("#chips").contains(a))) {
    if (!a.dataset.later) { a.dataset.later = "1"; a.addEventListener("blur", () => render(), { once: true }); }
    return;
  }
  render();
}

// Is the data still updating? Every run (every 10 min) writes status.json, and scripts/health.py checks each part.
// Too old a run means the timer stopped: a warning above the list. Problems with one part: in the footer.
const STALE_RUN = 40 * 60e3;
function healthHtml() {
  const runOld = state.run && Date.now() - state.run > STALE_RUN, offline = !navigator.onLine;
  $("#stale").hidden = !runOld && !offline;
  if (offline) $("#stale").textContent = `You're offline: showing the data saved on this device${state.run ? ` (from ${stamp(state.run)})` : ""}.`;
  else if (runOld) $("#stale").textContent = `⚠ No update since ${stamp(state.run)}. The numbers may be out of date.`;
  const h = state.health, last = state.run ? ` · last update ${stamp(state.run)}` : "";
  $("#health").innerHTML = !h ? (last ? `Data${last}` : "")
    : h.ok && !runOld ? `<span class="low">✓</span> All data up to date${last}`
    : `<span class="medium">⚠</span> ${esc([...(runOld ? ["Updates stopped"] : []), ...h.problems].join(" · "))}${last}`;
}

function locate(on) {
  const btn = $("#locate"), msg = $("#locmsg");
  if (!on) {
    if (state.watch != null) navigator.geolocation.clearWatch(state.watch);
    Object.assign(state, { watch: null, pos: null });
    btn.setAttribute("aria-pressed", "false"); msg.hidden = true; store.set("locate", false); render();
    return;
  }
  if (!navigator.geolocation) { msg.textContent = "Your browser can't share location."; msg.hidden = false; return; }
  btn.dataset.busy = "";
  state.watch = navigator.geolocation.watchPosition(
    (p) => {
      delete btn.dataset.busy;
      state.pos = [p.coords.latitude, p.coords.longitude];
      if (btn.getAttribute("aria-pressed") !== "true") STATS.act("locate"); // once per switch-on, not per GPS update
      btn.setAttribute("aria-pressed", "true"); store.set("locate", true);
      msg.hidden = true; renderQuietly();
    },
    (e) => {
      delete btn.dataset.busy;
      locate(false);
      STATS.act("locate_no");
      msg.textContent = e.code === 1 ? "Location blocked. Allow it in your browser settings to sort by distance." : "Couldn't get your location. Try again.";
      msg.hidden = false;
    },
    { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 },
  );
}

function bind() {
  const showTab = (tab) => { state.tab = tab; state.dd = null; state.profNew = false; store.set("tab", tab); render(); };
  $(".tabs").addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]"); if (!t) return;
    if (state.tab !== t.dataset.tab) STATS.act(`tab_${t.dataset.tab}`);
    showTab(t.dataset.tab);
  });
  $("#uni").addEventListener("click", (e) => {
    const b = e.target.closest("[data-uni]"); if (!b || b.dataset.uni === state.uni) return;
    state.uni = b.dataset.uni; store.set("uni", state.uni); STATS.act(`uni_${state.uni}`); render();
  });
  $("#chips").addEventListener("click", (e) => {
    const t = e.target.closest("[data-dd]");
    if (t) { state.dd = state.dd === t.dataset.dd ? null : t.dataset.dd; state.profNew = false; return render(); }
    const clear = e.target.closest("[data-ddclear]");
    if (clear) {
      const isC = (k) => FILTERS[state.tab].some((f) => f[0] === k && isCampus(f));
      state.on[state.tab] = state.on[state.tab].filter((k) => clear.dataset.ddclear === "campus" ? !isC(k) : isC(k));
      if (clear.dataset.ddclear === "more") clearFilters(state.tab);
      else state.dd = null;
      store.set("filters", state.on); return render();
    }
    const wd = e.target.closest("[data-mday]");
    if (wd) { state.mensa.wday = wd.dataset.mday; return render(); }
    const ms = e.target.closest("[data-msort]");
    if (ms) {
      state.mensa.sort = ms.dataset.msort; store.set("msort", state.mensa.sort);
      state.dd = null; return render();
    }
    const mm = e.target.closest("[data-mmeal]");
    if (mm) { state.mensa.meal = mm.dataset.mmeal || null; return render(); }
    const mx = e.target.closest("[data-mmx]");
    if (mx) {
      const k = mx.dataset.mmx, cur = state.mensaHide.mx?.[k] || 0, next = { 0: 1, 1: -1, "-1": 0 }[cur];
      const all = { ...state.mensaHide.mx }; if (next) all[k] = next; else delete all[k];
      setHide({ mx: all }); render();
      return $(`#chips [data-mmx="${CSS.escape(k)}"]`)?.focus();
    }
    // profiles: turn one on or off, save the filters as a new one, save changes, delete
    const pf = e.target.closest("[data-prof]");
    if (pf) { state.profNew = false; useProfile(state.tab, pf.dataset.prof); STATS.act("profile"); return render(); }
    if (e.target.closest("[data-prof-new]")) { state.profNew = true; render(); return $("#chips [data-prof-name]")?.focus(); }
    if (e.target.closest("[data-prof-add]")) { newProfile(state.tab, $("#chips [data-prof-name]")?.value); return render(); }
    if (e.target.closest("[data-prof-save]")) { saveProfile(state.tab); return render(); }
    if (e.target.closest("[data-prof-del]")) { deleteProfile(state.tab); return render(); }
    // Classrooms / Libraries: the quick toggle, tag chips, buildings, free for
    const q = e.target.closest("[data-quick]");
    if (q) { const k = q.dataset.quick, f = fOf(state.tab); setF(state.tab, { [k]: f[k] ? 0 : 1 }); STATS.act(`quick_${k}`); return render(); }
    const ft = e.target.closest("[data-ftri]");
    if (ft) {
      const k = ft.dataset.ftri, cur = fOf(state.tab)[k] || 0;
      setF(state.tab, { [k]: ft.hasAttribute("data-two") ? (cur ? 0 : 1) : triNext(cur) }); render();
      return $(`#chips [data-ftri="${k}"]`)?.focus();
    }
    const fb = e.target.closest("[data-fbx]");
    if (fb) {
      const b = fb.dataset.fbx, all = { ...fOf(state.tab).bx }, next = triNext(all[b] || 0);
      if (next) all[b] = next; else delete all[b];
      setF(state.tab, { bx: all }); render();
      return $(`#chips [data-fbx="${CSS.escape(b)}"]`)?.focus();
    }
    const fd = e.target.closest("[data-fdur]");
    if (fd) { const v = fd.dataset.fdur; setF("rooms", { dur: v === "day" ? "day" : +v }); return render(); }
    const mt = e.target.closest("[data-mtag]");
    if (mt) { // off → only these → hide → off
      const k = mt.dataset.mtag, next = { 0: 1, 1: -1, "-1": 0 }[mensa.tri(state.mensaHide[k])];
      setHide({ [k]: next }); STATS.act(`mtag_${k}_${next}`); render();
      return $(`#chips [data-mtag="${k}"]`)?.focus();
    }
    const c = e.target.closest("[data-k]"); if (!c) return;
    if (c.dataset.k === "mfav") { state.mensa.favOnly = !state.mensa.favOnly; return render(); }
    if (c.dataset.k === "fav" && state.tab === "trends") { state.tr.favOnly = !state.tr.favOnly; return render(); }
    if (c.dataset.k === "fav") { state.favFirst = !state.favFirst; store.set("favFirst", state.favFirst); return render(); }
    if (c.dataset.k === "emptiest") { state.emptiest = !state.emptiest; store.set("emptiest", state.emptiest); return render(); }
    const on = state.on[state.tab], k = c.dataset.k;
    if (!on.includes(k)) STATS.filter(`${{ spaces: "Study spaces", rooms: "Free rooms", trends: "Trends", mensa: "Mensa" }[state.tab]}: ${c.textContent}`);
    state.on[state.tab] = on.includes(k) ? on.filter((x) => x !== k) : [...on, k];
    store.set("filters", state.on); render();
  });
  // Filters → Hide: the words and the price range, once typed (on change, so typing isn't cut by a re-render)
  // the price range while dragging: keep the handles apart, move the bar and the labels (no re-render mid-drag)
  const rangeOf = (r) => {
    const box = r.closest(".frange"), bot = +box.dataset.bot, top = +box.dataset.top, [a, b] = box.querySelectorAll("input");
    if (+a.value > +b.value) (r === a ? a : b).value = r === a ? b.value : a.value;
    return { box, bot, top, lo: +a.value, hi: +b.value };
  };
  $("#chips").addEventListener("input", (e) => {
    const r = e.target.closest("[data-mrange]"); if (!r) return;
    const { box, bot, top, lo, hi } = rangeOf(r), at = (v) => (top > bot ? (v - bot) / (top - bot) * 100 : 0);
    box.style.setProperty("--a", `${at(lo)}%`); box.style.setProperty("--b", `${at(hi)}%`);
    const [l1, l2] = box.previousElementSibling.children;
    l1.innerHTML = priceL(lo, "min"); l2.innerHTML = priceL(hi, "max");
  });
  // one-handle sliders (seats, how full): the label and the bar while dragging, the filter once let go
  const oneVal = (r) => (r.dataset.frange === "seats" ? SEATS[+r.value] || 0 : +r.value >= 10 ? null : +r.value * 10);
  $("#chips").addEventListener("input", (e) => {
    const r = e.target.closest("[data-frange]"); if (!r) return;
    r.style.setProperty("--p", `${(+r.value / (+r.max || 1)) * 100}%`);
    r.previousElementSibling.innerHTML = r.dataset.frange === "seats" ? seatsL(oneVal(r)) : fullL(oneVal(r));
  });
  $("#chips").addEventListener("change", (e) => {
    const fr = e.target.closest("[data-frange]");
    if (fr) { setF(state.tab, { [fr.dataset.frange]: oneVal(fr) }); render(); return $(`#chips [data-frange="${fr.dataset.frange}"]`)?.focus(); }
    // the rooms' day and time (Filters → When)
    if (e.target.matches("[data-rday]")) { state.day = +e.target.value; if (state.day !== 0 && state.time === "now") state.time = "08:00"; STATS.act("day"); return render(); }
    if (e.target.matches("[data-rtime]")) { state.time = e.target.value; STATS.act("time"); return render(); }
    const w = e.target.closest("[data-mhide-words]"), r = e.target.closest("[data-mrange]");
    if (w) { setHide({ words: w.value.trim() }); return render(); }
    if (r) {
      const { bot, top, lo, hi } = rangeOf(r), which = r.dataset.mrange;
      setHide({ min: lo > bot ? lo : "", max: hi < top ? hi : "" }); render();
      return $(`#chips [data-mrange="${which}"]`)?.focus();
    }
  });
  $("#chips").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("[data-mhide-words]")) e.target.blur();
    if (e.key === "Enter" && e.target.matches("[data-prof-name]")) { newProfile(state.tab, e.target.value); render(); }
  });
  document.addEventListener("click", (e) => { if (state.dd && !e.target.closest(".dd")) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.dd) { closeMenu(); document.querySelector(".ddbtn")?.focus(); } });
  fillDays();
  $("#q").addEventListener("input", (e) => { state.q = e.target.value; render(); STATS.search(state.q); });
  $("#list").addEventListener("click", (e) => {
    const mv = e.target.closest("[data-mview]");
    if (mv) { state.mensa.view = mv.dataset.mview; store.set("mview", mv.dataset.mview); return render(); }
    const md = e.target.closest("[data-mday]");
    if (md) { state.mensa.wday = md.dataset.mday; return render(); }
    const ml = e.target.closest("[data-mlink]");
    if (ml) return openMensaChoice(ml.dataset.mlink); // the mensa's name: the map or its dishes, not the dish
    const one = e.target.closest("[data-mone]");
    if (one) { state.mensa.one = one.dataset.mone || null; return render(); }
    const dishFav = e.target.closest("[data-dish-fav]");
    if (dishFav) {
      e.stopPropagation();
      return openScope(dishFav.dataset.dishFav, "fav");
    }
    const dish = e.target.closest("[data-dish]");
    if (dish) return openDish(dish.dataset.dish);
    const truck = e.target.closest("[data-truck]");
    if (truck) return openTruck(truck.dataset.truck);
    const a = e.target.closest("a[data-how]");
    if (a) return STATS.click(a.dataset.how, a.dataset.title, a.dataset.building);
    const cb = e.target.closest("[data-cmp]");
    if (cb) return toggleCompare(cb.dataset.cmp);
    const hb = e.target.closest("[data-hide]");
    if (hb) {
      const k = hb.dataset.hide; hide(k);
      toast(`Hidden: ${k.slice(k.indexOf(":") + 1)}`, true, { label: "Undo", fn: () => hide(k, false) });
      return;
    }
    const gs = e.target.closest("[data-goto-space]"); // "Try … instead": scroll to that card and open it
    if (gs) {
      const t = gs.dataset.gotoSpace; state.openSpaces.add(t); render();
      document.querySelector(`.card[data-space="${CSS.escape(t)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const go = e.target.closest("[data-goto]");
    if (go) { STATS.act(`hint_${go.dataset.goto}`); showTab(go.dataset.goto); return scrollTo(0, 0); }
    const star = e.target.closest("[data-fav]");
    if (star) {
      const k = star.dataset.fav;
      if (!state.favs.delete(k)) state.favs.add(k);
      store.set("favs", [...state.favs]); STATS.act("favourite");
      // send just this change; if another device changed something meanwhile, show that too
      sync.changed(k, state.favs.has(k)).then((ch) => { if (ch) { state.favs = new Set(store.get("favs", [])); render(); } }).catch((e) => console.warn(e));
      return render();
    }
    // Trends tab: period, weekday to plan, a place's week
    if (e.target.closest(".tt-card")) return; // the rooms' week: its own open/close (details)
    const trp = e.target.closest("[data-trp]");
    if (trp) { state.tr.period = trp.dataset.trp; store.set("trPeriod", state.tr.period); return render(); }
    const tk = e.target.closest("[data-trkind]");
    if (tk) { state.tr.kind = tk.dataset.trkind; store.set("trKind", state.tr.kind); return render(); }
    const tcd = e.target.closest("[data-trcday]");
    if (tcd) { state.tr.cday = tcd.dataset.trcday === "week" ? "week" : +tcd.dataset.trcday; return render(); }
    const tbd = e.target.closest("[data-trbday]");
    if (tbd) { state.tr.bday = tbd.dataset.trbday === "week" ? "week" : +tbd.dataset.trbday; return render(); }
    const tbo = e.target.closest("[data-trbopen]");
    if (tbo) { state.tr.bopen = state.tr.bopen === tbo.dataset.trbopen ? null : tbo.dataset.trbopen; return render(); }
    const trd = e.target.closest("[data-trday]");
    if (trd) { state.tr.day = +trd.dataset.trday; return render(); }
    const tro = e.target.closest("[data-tropen]");
    if (tro) { const t = tro.dataset.tropen; if (!state.tr.open.delete(t)) state.tr.open.add(t); return render(); }
    if (e.target.closest(".tpick")) return;
    const fd = e.target.closest("[data-fday]");
    if (fd) { state.fday.set(fd.closest("[data-space]").dataset.space, +fd.dataset.fday); STATS.act("forecast_day"); return render(); }
    // The whole card opens a room's day schedule or a space's details (the title button is the keyboard way in).
    const card = e.target.closest(".card[data-room], .card[data-space]");
    if (!card || e.target.closest("a, .more") || getSelection().toString()) return;
    const room = card.dataset.room != null, t = room ? card.dataset.room : card.dataset.space, set = room ? state.opened : state.openSpaces;
    if (set.delete(t)) return render();
    set.add(t); STATS.act(room ? "schedule" : "details"); render();
  });
  // Trends tab: a time was picked (the invisible <select> inside each .tpick)
  // the week's food trucks, folded or open: kept for next time (toggle doesn't bubble, so listen while capturing)
  $("#list").addEventListener("toggle", (e) => { if (e.target.matches?.("details.trucksweek")) mensa.setTrucksOpen(e.target.open); }, true);
  $("#list").addEventListener("change", (e) => {
    const c = e.target.dataset?.trsel; // the period dropdown
    if (c === "period") { state.tr.period = e.target.value; store.set("trPeriod", e.target.value); return render(); }
    const k = e.target.dataset?.tp; if (!k) return;
    state.tr[k] = +e.target.value;
    if (k === "from" && state.tr.until <= state.tr.from) state.tr.until = state.tr.from + 1;
    if (k === "until" && state.tr.from >= state.tr.until) state.tr.from = state.tr.until - 1;
    render();
  });
  $("#locate").addEventListener("click", () => locate(state.watch == null));
}

// Home campus: listed first, and the Trends tab (its campus chip) and the map start there
function setHome(home) {
  state.home = home; store.set("home", home);
  const key = CAMPUS.find(([, name]) => name === home)?.[0];
  state.on.trends = key ? [key] : []; store.set("filters", state.on);
  render(); toast(home ? `Home campus: ${campusLabel(home)}` : "No home campus");
}

function setupCompare() {
  const dlg = $("#cmpdlg");
  $("#cmpFab").addEventListener("click", () => state.cmp.size >= 2 ? showCompare() : toast("Pick one more with ⇄ to compare"));
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    if (e.target.closest("[data-act=clear]")) { state.cmp.clear(); store.set("compare", []); render(); return dlg.close(); }
    const d = e.target.closest("[data-trcday]");
    if (d) { state.tr.cday = d.dataset.trcday === "week" ? "week" : +d.dataset.trcday; return showCompare(); }
    const x = e.target.closest("[data-cmp]");
    if (x) toggleCompare(x.dataset.cmp);
  });
}

function setupWeek() {
  const dlg = $("#week");
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    if (e.target.closest("[data-act=trends]")) { dlg.close(); state.tab = "trends"; store.set("tab", "trends"); render(); scrollTo(0, 0); }
    if (e.target.closest("a.n")) dlg.close(); // the go-to place on the map
  });
  showWeek({ force: PREVIEW });
  // ?preview shows it once: taken out of the address, so a refresh doesn't show it again
  if (PREVIEW) history.replaceState(null, "", location.pathname + location.hash);
  // the app is often left open: check again when it comes back to the front (a new week may have started)
  document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(showWeek, 1500); });
}

// ---- Settings (the gear in the header, and the footer link)
const applyTheme = (t) => {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
};
function setupSettings() {
  const dlg = $("#settings");
  const opt = (v, label, cur) => `<option value="${v}"${v === cur ? " selected" : ""}>${label}</option>`;
  const check = (k, label, on) => `<label class="tog"><input type="checkbox" data-set="${k}"${on ? " checked" : ""}><span>${label}</span></label>`;
  const show = () => {
    const code = sync.syncOn() && sync.syncCode(), theme = store.get("theme", "auto");
    dlg.querySelector(".body").innerHTML = `
      ${sync.SYNC_URL ? `<section><h3>★ Sync favourites</h3>
        <p class="sub">${code ? `On, with the code <b>${esc(code)}</b>.` : "Off: your favourites are only on this device."}</p>
        <p><button type="button" class="chip" data-set="sync">${code ? "Code, undo and earlier versions" : "Set up sync"}</button></p></section>` : ""}
      <section><h3 class="home-head">${HOME_ICON} Home campus</h3>
        <p class="sub">Its places come first, and the Trends tab and the map start there.</p>
        <select data-set="home" aria-label="Home campus">${opt("", "Not set", state.home)}${CAMPUS.map(([, n]) => opt(n, campusLabel(n), state.home)).join("")}</select></section>
      <section><h3>Appearance</h3>
        <div class="seg" role="group" aria-label="Appearance">${[["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) =>
          `<button type="button" data-theme-pick="${v}" aria-pressed="${v === theme}">${l}</button>`).join("")}</div>
        <p class="sub">Auto follows your phone or computer.</p></section>
      <section><h3>Open on</h3>
        <select data-set="start" aria-label="Tab to open on">${opt("", "The tab you used last", store.get("startTab", ""))}${opt("spaces", "Libraries & lounges", store.get("startTab", ""))}${opt("rooms", "Empty classrooms", store.get("startTab", ""))}${opt("trends", "Trends", store.get("startTab", ""))}${opt("mensa", "Mensa", store.get("startTab", ""))}</select></section>
      <section><h3>Mensa price</h3>
        <div class="seg" role="group" aria-label="Mensa price">${mensa.GROUPS.map((g, i) =>
          `<button type="button" data-group-pick="${i}" aria-pressed="${i === state.group}">${g}</button>`).join("")}</div>
        <p class="sub">The prices the Mensa tab shows, sorts and filters by. Staff: Mitarbeitende.</p>
        ${check("showTrucks", "Show food trucks on Today and This week", showTrucks())}</section>
      <section><h3>Extras</h3>
        ${check("digest", "“This week” pop-up on Mondays: the go-to place, the busiest one and the calmest day", store.get("digest", true))}
        ${check("timetable", "Your favourite classrooms’ week in the Trends tab", store.get("timetable", true))}</section>
      <section><h3>Hidden places</h3>
        ${state.hidden.size ? `<p class="sub">Left out of the list, Trends and the map.</p><ul class="hiddenlist">${[...state.hidden].sort().map((k) =>
          `<li><span>${esc(k.slice(k.indexOf(":") + 1))}<small>${k.startsWith("room:") ? "classroom" : "library or lounge"}</small></span>
           <button type="button" class="chip" data-unhide="${esc(k)}">Show again</button></li>`).join("")}</ul>
          <p><button type="button" class="chip" data-set="unhideall">Show all again</button></p>`
        : `<p class="sub">Nothing hidden. “Hide” on any card leaves a place out of the list, Trends and the map.</p>`}</section>
      <section><h3>Data</h3><p class="sub">${$("#health").innerHTML || "No status yet."}</p></section>`;
  };
  const open = () => { show(); dlg.showModal(); dlg.focus(); STATS.act("settings_open"); }; // focus: the window, not its ×
  $("#gear").addEventListener("click", open);
  $("#setOpen").addEventListener("click", open);
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close();
    const th = e.target.closest("[data-theme-pick]");
    if (th) { const t = th.dataset.themePick; store.set("theme", t); applyTheme(t); show(); return; }
    const gp = e.target.closest("[data-group-pick]");
    if (gp) { state.group = +gp.dataset.groupPick; store.set("priceGroup", state.group); render(); show(); return; }
    const uh = e.target.closest("[data-unhide]");
    if (uh) { hide(uh.dataset.unhide, false); show(); return; }
    const b = e.target.closest("button[data-set]")?.dataset.set;
    if (b === "unhideall") { state.hidden.clear(); store.set("hidden", []); render(); show(); return; }
    if (b === "sync") { dlg.close(); $("#syncOpen").click(); }
  });
  dlg.addEventListener("change", (e) => {
    const k = e.target.dataset.set, v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (k === "home") setHome(v);
    else if (k === "start") { store.set("startTab", v); toast(v ? "Opens on that tab from now on" : "Opens on the tab you used last"); }
    else if (k === "digest" || k === "timetable" || k === "showTrucks") { store.set(k, v); render(); }
  });
}

// The free-rooms day picker: today and the next 6 days. Built again when the date has changed since
// (an app left open overnight), keeping the same date selected if it is still in range.
let daysFor = "";
function fillDays() {
  const today = new Date().toDateString();
  if (daysFor === today) return;
  if (daysFor) {
    const was = new Date(daysFor); was.setDate(was.getDate() + state.day);
    state.day = Math.max(0, Math.round((was - new Date(today)) / 864e5));
    if (state.day > 6) state.day = 0;
    if (state.day === 0 && state.time !== "now" && was < new Date(today)) state.time = "now";
  }
  daysFor = today;
}
// Filters → When (Classrooms): today and the next 6 days; now or a half hour 07:00–20:30
const dayOptions = () => Array.from({ length: 7 }, (_, i) => {
  const d = new Date(); d.setDate(d.getDate() + i);
  const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "long" });
  return `<option value="${i}"${i === state.day ? " selected" : ""}>${name}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</option>`;
}).join("");
const SLOTS = Array.from({ length: 28 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const timeOptions = () => (state.day === 0 ? [["now", "Now"]] : []).concat(SLOTS.map((t) => [t, t]))
  .map(([v, l]) => `<option value="${v}"${v === state.time ? " selected" : ""}>${l}</option>`).join("");

// "Add to home screen", as on Poly+Uni Agenda: phones only, from the first visit, until closed.
// Android: the browser's own install dialog; iPhone: how to do it (Safari has no button for it).
function setupInstall() {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return STATS.act("home_open");
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua);
  if (!/Android|iPhone|iPad|iPod/.test(ua) || /Instagram|FBAN|FBAV|Line\//.test(ua)) return; // in-app browsers can't add
  if (store.get("a2hs", "") === "no") return;
  const bar = $("#a2hs"), never = () => store.set("a2hs", "no");
  const show = () => setTimeout(() => { bar.hidden = false; }, 8000);
  $("#a2hsX").addEventListener("click", () => { bar.hidden = true; never(); STATS.act("a2hs_no"); });
  window.addEventListener("appinstalled", () => { bar.hidden = true; never(); STATS.act("installed"); });
  if (ios) {
    // iPhone/iPad: Apple lets no website add itself, so the steps are the best we can do (no Add button here).
    const dots = '<svg viewBox="0 0 24 24" fill="currentColor" aria-label="three dots"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    const share = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Share"><path d="M12 3v12M8.5 6.5 12 3l3.5 3.5M8 10H6v10h12V10h-2"/></svg>';
    $("#a2hsText").innerHTML = `<strong>Add Room Finder to your home screen</strong><ol>
      <li>Tap ${dots} at the bottom right</li><li>Tap Share ${share}</li><li>Tap “Add to Home Screen”</li></ol>`;
    return show();
  }
  window.addEventListener("beforeinstallprompt", (ev) => { // Chrome/Edge/Samsung on Android: one-tap install
    ev.preventDefault();
    $("#a2hsText").textContent = "Add Room Finder to your home screen: one tap to find a free spot.";
    $("#a2hsAdd").hidden = false;
    $("#a2hsAdd").onclick = () => { bar.hidden = true; ev.prompt(); };
    show();
  });
}

async function main() {
  // Offline mode (site/sw.js): the site and its last data stay on the device
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch((e) => console.warn(e));
  addEventListener("offline", () => render());
  addEventListener("online", () => refreshAll({ quiet: true }));
  setupInstall(); // first: Android fires its event early
  bind();
  setupSettings(); // before the data: Appearance etc. work even offline
  STATS.view();
  try {
    await Promise.all([loadSpaces(), loadRooms()]);
  } catch (e) {
    $("#list").innerHTML = `<p class="empty">Couldn't load data. Check your connection.<br><button type="button" class="chip" id="retry">Try again</button></p>`;
    $("#retry").addEventListener("click", () => location.reload());
    addEventListener("online", () => location.reload(), { once: true });
    console.error(e);
    return;
  }
  // ?day=YYYY-MM-DD opens the Mensa tab on one day (e.g. to check a past day's photos). Any day that's in the menus.
  const dayParam = new URLSearchParams(location.search).get("day");
  if (dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam)) {
    Object.assign(state, { tab: "mensa" });
    state.mensa.view = "today"; state.mensa.day = dayParam;
    if (!state.menus) await loadMenus();
  }
  // From the map's mensa popup (./#mensa=<name>): that mensa's dishes today
  const oneFromHash = () => {
    let one = "";
    try { one = decodeURIComponent(location.hash.match(/^#mensa=(.+)/)?.[1] ?? ""); } catch {}
    if (!one) return false;
    Object.assign(state, { tab: "mensa" }); Object.assign(state.mensa, { view: "today", one, day: null });
    history.replaceState(null, "", location.pathname);
    return true;
  };
  oneFromHash();
  addEventListener("hashchange", () => { if (oneFromHash()) render(); });
  // From a map popup (map.html → ./#space=<title>): that space alone, details open, whatever the chips say.
  let from = "";
  try { from = decodeURIComponent(location.hash.match(/^#space=(.+)/)?.[1] ?? ""); } catch {}
  if (from) {
    Object.assign(state, { tab: "spaces", q: from, on: { ...state.on, spaces: [] } });
    $("#q").value = from; state.openSpaces.add(from);
    history.replaceState(null, "", location.pathname);
  }
  render();
  setupWeek();
  setupCompare();
  setupDish();
  setupScope();
  setupChoice();
  // from the map's mensa popup (./#dish=<id>): that dish's window, once the menus are in
  const dishFromHash = async () => {
    let id = "";
    try { id = decodeURIComponent(location.hash.match(/^#dish=(.+)/)?.[1] ?? ""); } catch {}
    if (!id) return;
    history.replaceState(null, "", location.pathname);
    state.tab = "mensa"; state.mensa.view = "today"; state.mensa.day = id.split("|")[1] || null;
    if (!state.menus || menusLoading) await (menusLoading || loadMenus());
    render(); openDish(id);
  };
  dishFromHash();
  addEventListener("hashchange", dishFromHash);
  if (!state.menus) setTimeout(loadMenus, state.tab === "mensa" ? 0 : 3000); // the Mensa tab opens without waiting
  // Resume "near me" without a prompt if the user already granted it.
  if (store.get("locate", false)) {
    const p = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
    if (p?.state === "granted") locate(true);
  }
  // every minute while the page is in front (a hidden tab or app catches up when it comes back, see below)
  setInterval(async () => { if (document.hidden) return; try { await loadSpaces(); renderQuietly(); } catch {} }, 60000);
  pullToRefresh();
  setupSync();
  // favourites starred on other devices: now, every 30 s while the page is in front, and when you come back to it
  const syncFavs = () => { if (!document.hidden) pullFavs().then((changed) => { if (changed) { renderQuietly(); if ($("#sync").open) $("#syncOpen").dispatchEvent(new Event("refresh")); } }); };
  syncFavs();
  setInterval(syncFavs, 30000);
  document.addEventListener("visibilitychange", syncFavs);
  addEventListener("focus", syncFavs);
  // The home-screen app is often reopened after hours: refresh at once instead of showing old numbers.
  let hidden = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hidden = Date.now();
    else if (hidden && Date.now() - hidden > 60000) refreshAll({ quiet: true });
  });
}

// ---- favourites sync (site/sync.js): a sync code instead of an account
async function pullFavs() {
  try {
    const changed = await sync.pull();
    if (changed) state.favs = new Set(store.get("favs", []));
    return changed;
  } catch (e) { console.warn(e); return false; } // offline: keep this device's favourites, try again next time
}

// "· ☁ Synced" with a dot when it sits on the same line as "updated …" (wide screens), without one when it
// starts its own line (phones). Measured after layout: try with the dot, drop it if the badge wrapped.
function fitBadge() {
  const badge = $("#syncBadge"), text = $("#updated");
  if (badge.hidden) return;
  badge.classList.add("inline");
  const lines = text.getClientRects(), last = lines[lines.length - 1];
  if (last && Math.abs(badge.getBoundingClientRect().top - last.top) > 4) badge.classList.remove("inline");
}
addEventListener("resize", () => requestAnimationFrame(fitBadge));

// "Recent changes" in the sync window: what was added or removed, when, and on which device
function historyHtml() {
  const h = sync.history();
  if (!h.length) return "";
  const name = (k) => esc(k.slice(k.indexOf(":") + 1));
  const items = h.map((e) => {
    const what = e.note ? esc(e.note) : [
      ...e.add.map((k) => `<span class="add">★ ${name(k)}</span>`),
      ...e.del.map((k) => `<span class="del">☆ ${name(k)}</span>`),
    ].join(", ");
    const who = e.from === "here" ? "This device" : e.from === "other" ? "Another device" : "Sync";
    return `<li><time>${stamp(new Date(e.t))}</time><span><b>${who}:</b> ${what}</span></li>`;
  }).join("");
  return `<details class="hist"${h.length ? " open" : ""}><summary>Recent changes</summary><ul>${items}</ul></details>`;
}

function setupSync() {
  if (!sync.SYNC_URL) return; // no sync service configured: no link
  const dlg = $("#sync"), open = $("#syncOpen"); // the (hidden) trigger: the badge, the hint and Settings click it
  const fav = () => { state.favs = new Set(store.get("favs", [])); render(); };
  const show = (err = "") => {
    const code = sync.syncCode();
    dlg.querySelector(".body").innerHTML = code ? `
      <p>This device is synced with the code</p>
      <p class="code"><b>${esc(code)}</b> <button type="button" class="chip" data-act="copy">Copy</button></p>
      <p class="sub">To get the same favourites on another device, open “Sync favourites” there and enter this code.
        ${sync.lastSynced() ? `Last synced ${stamp(new Date(sync.lastSynced()))}.` : ""}</p>
      <p class="sub">Anyone who knows the code can see and change your favourites, nothing else.</p>
      <div class="vers" id="vers"></div>
      ${historyHtml()}
      <p class="acts"><button type="button" class="chip" data-act="off">Stop syncing on this device</button></p>` : `
      <p>Keep the same favourites on your phone and computer. No account: one code connects your devices.</p>
      <p class="acts"><button type="button" class="chip on" data-act="new">Create a sync code</button></p>
      <p class="sub">Already have a code from another device?</p>
      <form class="join" data-act="join"><input name="code" placeholder="e.g. blue-tiger-4821" autocomplete="off"
        autocapitalize="none" spellcheck="false" aria-label="Sync code"><button type="submit" class="chip">Connect</button></form>`;
    dlg.querySelector(".err").textContent = err;
    if (code) fillVersions();
  };
  // Undo and earlier versions: kept by the sync service, so the same on every device (nothing shown with an
  // older sync service that has no history yet)
  let vers = [];
  const verTime = (v) => stamp(new Date(v.updated > 1e14 ? v.updated / 1000 : v.updated)); // a rev is ms × 1000 + random
  const fillVersions = async () => {
    const box = dlg.querySelector("#vers");
    if (!box) return;
    try { vers = await sync.versions(); } catch (e) { console.warn(e); vers = []; }
    if (!vers?.length || !dlg.contains(box)) { box.innerHTML = ""; return; }
    const now = state.favs, name = (k) => esc(k.slice(k.indexOf(":") + 1));
    const diff = (f) => {
      const add = f.filter((k) => !now.has(k)), del = [...now].filter((k) => !f.includes(k));
      const list = (xs, sign) => xs.slice(0, 3).map((k) => `<span class="${sign === "★" ? "add" : "del"}">${sign} ${name(k)}</span>`).join(", ") + (xs.length > 3 ? ` +${xs.length - 3}` : "");
      return [list(add, "★"), list(del, "☆")].filter(Boolean).join(", ") || "same as now";
    };
    box.innerHTML = `<p class="acts"><button type="button" class="chip" data-act="undo">↶ Undo last change</button>
        <span class="sub">${diff(vers[0].favs)}</span></p>
      <details class="hist vlist"><summary>Earlier versions (${vers.length})</summary><ul>${vers.map((v, i) =>
        `<li><time>${verTime(v)}</time><span>${v.favs.length} favourite${v.favs.length === 1 ? "" : "s"}: ${diff(v.favs)}</span>
          <button type="button" class="chip" data-act="restore" data-i="${i}">Restore</button></li>`).join("")}</ul></details>`;
  };
  open.addEventListener("click", () => { show(); dlg.showModal(); dlg.focus(); STATS.act("sync_open"); }); // focus: the window, not its ×
  open.addEventListener("refresh", () => show()); // new changes arrived while the window is open
  $("#syncHintGo").addEventListener("click", () => open.click());
  $("#syncBadge").addEventListener("click", () => open.click());
  $("#syncHintX").addEventListener("click", () => {
    store.set("syncHint", "no"); render();
    toast("OK. “Sync favourites” stays at the bottom of the page.");
  });
  dlg.addEventListener("click", async (e) => {
    if (e.target === dlg || e.target.closest("[data-act=close]")) return dlg.close(); // tap outside or ×
    const act = e.target.closest("button[data-act]")?.dataset.act;
    try {
      if (act === "new") { await sync.create(); show(); render(); STATS.act("sync_new"); }
      else if (act === "copy") { await navigator.clipboard?.writeText(sync.syncCode()); toast("✓ Code copied"); }
      else if (act === "off") { sync.disconnect(); show(); render(); }
      else if (act === "undo" || act === "restore") {
        const v = vers[act === "undo" ? 0 : +e.target.closest("[data-i]").dataset.i];
        if (!v) return;
        await sync.restore(v.favs, verTime(v)); fav(); show();
        toast(act === "undo" ? "↶ Undone on all your devices" : "✓ Brought back on all your devices"); STATS.act(`sync_${act}`);
      }
    } catch (err) { console.warn(err); show("Couldn't reach the sync service. Check your connection and try again."); }
  });
  dlg.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = sync.cleanCode(e.target.elements.code.value);
    if (!sync.validCode(code)) return show("That doesn't look like a sync code. It has three parts, like blue-tiger-4821.");
    try { await sync.connect(code); fav(); show(); toast("✓ Synced"); STATS.act("sync_join"); }
    catch (err) {
      console.warn(err);
      show(err.code === "unknown" ? "No device uses this code. Check it under “Sync favourites” on your other device."
        : "Couldn't connect. Check the code and your connection, then try again.");
    }
  });
}

// Pull-down and reopening the app both come here. Shows what happened: the data itself only changes
// every ~10 minutes (when the GitHub workflow runs), so "updated" says how fresh it is.
let refreshing = null;
function refreshAll({ quiet = false } = {}) {
  if (refreshing) return refreshing;
  const t0 = Date.now();
  refreshing = Promise.all([loadSpaces(), loadRooms(), pullFavs(), state.menus ? loadMenus() : null])
    .then(() => { newDay(); render(); return true; }, (e) => { console.error(e); return false; })
    .then(async (ok) => {
      await new Promise((r) => setTimeout(r, Math.max(0, 600 - (Date.now() - t0)))); // long enough to see "Refreshing…"
      if (!quiet || !ok) toast(ok ? `✓ Updated · latest data from ${state.updated ? stamp(state.updated) : "now"}` : "Couldn't refresh. Check your connection.", ok);
      refreshing = null;
      return ok;
    });
  return refreshing;
}

// After midnight: a new day list, and the Trends tab's "plan a day" moves on to today
let trDayFor = new Date().toDateString();
function newDay() {
  fillDays();
  if (trDayFor !== new Date().toDateString()) {
    trDayFor = new Date().toDateString();
    const wd = todayWd(); state.tr.day = wd < 5 ? wd : 0;
  }
}

function toast(text, ok = true, action = null) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); document.body.append(el); }
  el.textContent = text;
  if (action) { // e.g. Undo
    const b = document.createElement("button"); b.type = "button"; b.className = "tact"; b.textContent = action.label;
    b.addEventListener("click", () => { action.fn(); el.className = el.className.replace(" show", ""); });
    el.append(b);
  }
  el.className = (ok ? "toast show" : "toast show bad") + (action ? " act" : "");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.className = el.className.replace(" show", ""); }, action ? 5000 : 2500);
}

// Pull down to refresh, for the app added to the home screen: it has no reload button, and iOS gives it no
// pull-to-refresh of its own. In a normal browser tab the browser's own pull-to-refresh is used instead.
function pullToRefresh() {
  if (!(navigator.standalone || matchMedia("(display-mode: standalone)").matches)) return;
  const PULL = 60; // px of finger travel that triggers it
  const ind = document.createElement("div");
  ind.className = "ptr";
  ind.setAttribute("aria-hidden", "true");
  document.body.prepend(ind);
  let y0 = null, x0 = 0, d = 0, decided = false;
  const show = (px, text) => { ind.textContent = text; ind.style.transform = `translate(-50%, ${px}px)`; ind.style.opacity = px > 0 ? 1 : 0; };
  const reset = () => { y0 = null; d = 0; decided = false; ind.style.transition = "transform .2s, opacity .2s"; show(0, ""); };
  addEventListener("touchstart", (e) => {
    // at the top of the page (iOS's rubber band can make scrollY slightly negative)
    y0 = !refreshing && scrollY <= 1 && e.touches.length === 1 ? e.touches[0].clientY : null;
    x0 = e.touches[0].clientX; decided = false; ind.style.transition = "none";
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    const t = e.touches[0], dx = Math.abs(t.clientX - x0);
    d = t.clientY - y0;
    if (!decided) {
      if (d < 8 && dx < 8) return; // too small to tell the direction yet
      if (d <= 0 || dx > d) { reset(); return; } // scrolling up or swiping sideways (e.g. the campus chips)
      decided = true;
    }
    if (d <= 0) { show(0, ""); return; }
    show(Math.min(d, 130) * 0.6, d >= PULL ? "↻ Release to refresh" : "↓ Pull to refresh");
  }, { passive: true });
  const end = async () => {
    if (y0 == null) return;
    const go = decided && d >= PULL;
    y0 = null;
    if (!go) { reset(); return; }
    ind.style.transition = "transform .2s"; show(48, "Refreshing…");
    await refreshAll();
    reset();
  };
  addEventListener("touchend", end);
  addEventListener("touchcancel", () => reset());
}

main();
