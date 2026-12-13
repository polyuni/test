import { buildingLabel, BUILDINGS, campusOf, uniOf, roomTitle, occupancyLevel, openingStatus, roomStatus, shortStay, hhmm, esc, getJSON, withExtra, HOME_ICON } from "./logic.js";
import { campusStyle, systemPalette, applyPalette, plantTrees, onTiles, polys, inPoly } from "./map-style.js";
import { pull as pullFavs } from "./sync.js";
import { usual, period } from "./trends.js";
import { favsAt, mensaOpen, hoursOn, dishesAt, miniCard, dishId, MENSA_SPACE, busyWord, photo, noPhoto } from "./mensa.js";
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
const VIEWS = { z: { center: [8.5487, 47.3772], zoom: 16.6 }, h: { center: [8.5085, 47.4085], zoom: 16.4 },
  i: { center: [8.5495, 47.3972], zoom: 16.4 }, o: { center: [8.5465, 47.4125], zoom: 16.2 } };
const CAMPUS_VIEW = { Zentrum: "z", "Hönggerberg": "h", Irchel: "i", Oerlikon: "o" };
const readLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
// map.html#spaces@HG (from the list or the Trends tab): open on that building, its popup open.
// Otherwise on the home campus (set in the list's footer), else Zentrum.
const [hashMode, focusB] = decodeURIComponent(location.hash.slice(1)).split("@");
const focus = BUILDINGS[focusB] ? focusB : null;
const home = readLS("home", "");
const START = focus ? { center: [BUILDINGS[focus][1], BUILDINGS[focus][0]], zoom: 17.3 } : VIEWS[CAMPUS_VIEW[home] || "z"];
const STYLES = { "3D": 60, "Flat": 0 }; // name: camera pitch (same map style, so switching is instant)
let current = "3D";

// ---- ETH buildings: the OSM outlines that contain one of our building points, drawn in ETH colour
// as their own layer on top (recolouring the base layer by id glitched). Tiles only load for what is
// on screen, so keep collecting as the user pans.
const PTS = Object.entries(BUILDINGS).map(([b, [lat, lon]]) => [[lon, lat], uniOf(b)]);
// A tile feature can bundle many buildings (MultiPolygon). So: take every feature that holds a university
// point out of the base layer (by id) and redraw it in our own layer, ETH and UZH polygons in their colour, the rest grey.
// Drawing a copy on top instead made the walls flicker (two identical shapes fighting).
// shortcut: a building cut by a tile edge only gets the half under its point coloured; ship a footprint file if that shows.
// OSM often has a building twice: its outline (hide_3d, not extruded) and its parts (extruded, with
// heights). A polygon is ETH's (or UZH's) if it holds one of its points, or if it is a part lying inside such an outline.
const ethIds = new Set(), pieces = new Map(), outlines = new Map(); // outlines: key -> [poly, uni]
const pointIn = (poly) => PTS.find(([p]) => inPoly(poly, p))?.[1];
const middle = ([ring]) => ring.reduce(([x, y], [a, b]) => [x + a / ring.length, y + b / ring.length], [0, 0]);
// "eth", "uzh" or undefined (a neighbour)
const uniIn = (poly) => pointIn(poly) ?? [...outlines.values()].find(([o]) => inPoly(o, middle(poly)))?.[1];
function collectEth() {
  // Below z14 (or while z13 tiles still stand in) tiles merge whole blocks into one shape: an old-town block
  // holding a UZH point would turn every house in it blue. Only read full-detail z14 tiles.
  if (map.getZoom() < 14 || !map.isSourceLoaded("openmaptiles")) return;
  const fs = map.querySourceFeatures("openmaptiles", { sourceLayer: "building" });
  const n = pieces.size;
  for (const f of fs) for (const poly of polys(f.geometry)) { const u = pointIn(poly); if (u) outlines.set(JSON.stringify(poly[0][0]), [poly, u]); }
  for (const f of fs) if (f.id != null && !ethIds.has(f.id) && polys(f.geometry).some(uniIn)) ethIds.add(f.id);
  for (const f of fs) if (ethIds.has(f.id)) for (const poly of polys(f.geometry)) {
    const key = f.id + JSON.stringify(poly[0][0]);
    if (!pieces.has(key)) pieces.set(key, { type: "Feature", geometry: { type: "Polygon", coordinates: poly }, properties: { ...f.properties } });
  }
  if (pieces.size !== n) {
    for (const p of pieces.values()) p.properties.uni = uniIn(p.geometry.coordinates) ?? ""; // outlines may have arrived after the parts
    map.getSource("eth")?.setData({ type: "FeatureCollection", features: [...pieces.values()] });
  }
}
let baseFilter;
function hideInBase() {
  if (ethIds.size && baseFilter) map.setFilter("building-3d", ["all", baseFilter, ["!", ["in", ["id"], ["literal", [...ethIds]]]]]);
}
function addEthLayers() {
  baseFilter = map.getFilter("building-3d");
  map.addSource("eth", { type: "geojson", data: { type: "FeatureCollection", features: [...pieces.values()] } });
  const solid = ["!", ["has", "hide_3d"]], shape = {
    "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10], "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0] };
  // the neighbours that came along in the same tile feature keep the normal cream; ETH ones turn blue, UZH ones their own blue
  const of = (u) => ["all", solid, ["==", ["get", "uni"], u]];
  map.addLayer({ id: "eth-others", type: "fill-extrusion", source: "eth", filter: of(""),
    paint: { "fill-extrusion-color": map.getPaintProperty("building-3d", "fill-extrusion-color"), ...shape } }, "street-name");
  for (const u of ["eth", "uzh"]) map.addLayer({ id: u, type: "fill-extrusion", source: "eth", filter: of(u),
    paint: { "fill-extrusion-color": systemPalette()[u], ...shape } }, "street-name");
  hideInBase();
}

// ---- live occupancy, one pin per building
const fail = (text) => {
  const e = document.getElementById("maperr");
  e.innerHTML = `${text}<br><a href="./">Back to the list</a>`; e.hidden = false;
};
// Loaded now and again every minute while the map is in front, like the list (see refresh below)
const fetchAll = () => Promise.all([...["data/spaces.json", "data/availability.json", "data/rooms.json"].map(getJSON),
  getJSON("data/uzh_spaces.json").catch(() => ({ spaces: [] })), getJSON("data/trends.json").catch(() => null),
  getJSON("data/eth_extra.json").catch(() => null)]);
const loading = fetchAll();

// Most important first: the map starts while the data loads, looking straight down (only the few tiles
// under the campus, the biggest download), then tilts to 3D once those are drawn.
let map;
try {
  maplibregl.setWorkerUrl("vendor/maplibre-gl-csp-worker.js"); // the CSP build loads its worker from a file
  map = new maplibregl.Map({
    container: "map", style: campusStyle(), ...START, maxPitch: 70,
    minZoom: 12, maxBounds: [[8.40, 47.33], [8.65, 47.45]], // stay around Zurich: you can't get lost off the map
    attributionControl: { compact: true },
  });
} catch (e) { fail("Your browser can't show the map (WebGL is off or not supported)."); throw e; }
// compass: tap to face north again. No +/- on touch screens: there you pinch.
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showZoom: !matchMedia("(pointer: coarse)").matches }));
map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true }));
map.once("load", () => { if (current === "3D" && !map.isMoving()) map.easeTo({ pitch: STYLES["3D"], bearing: -25, duration: 1200 }); });
// before the await below, or the map's first "style.load" could be missed
map.on("style.load", () => { addEthLayers(); plantTrees(map); });
onTiles(map, collectEth);
// Show the buildings once our copies are drawn (hiding first left a gap, then blue) and the base tiles are
// re-cut without them: setFilter applies a few frames later, and until then both copies fought (stripes).
let waiting = false;
const showBuildings = () => map.getLayer("building-3d") && map.setPaintProperty("building-3d", "fill-extrusion-opacity", 1);
map.on("sourcedata", (e) => {
  if (e.sourceId === "eth" && e.isSourceLoaded && pieces.size) { hideInBase(); waiting = true; }
  else if (waiting && e.sourceId === "openmaptiles" && e.tile && map.isSourceLoaded("openmaptiles")) { waiting = false; showBuildings(); }
});
setTimeout(showBuildings, 3000); // no ETH building in sight: show the rest anyway

let byBuilding = new Map(), roomsBy = new Map(), trMeta = null, loadedAt = 0, menus = null;
const add = (m, b, x) => BUILDINGS[b] && (m.get(b) ?? m.set(b, []).get(b)).push(x);
function useData([spaces, avail, roomData, uzh, tr, extra]) {
  const live = withExtra(new Map(avail.data.map((a) => [a.id, a.attributes])), extra);
  // places hidden in the list (Hide, "hidden" in localStorage) stay off the map too
  const hidden = new Set(readLS("hidden", []));
  spaces = { data: spaces.data.filter(({ attributes: a }) => !hidden.has(`space:${a.title}`)) };
  uzh = { spaces: uzh.spaces.filter((u) => !hidden.has(`space:${u.title}`)) };
  roomData = { rooms: roomData.rooms.filter((r) => !hidden.has(`room:${roomTitle(r)}`)) };
  const spacesBy = new Map(), rooms = new Map();
  for (const { attributes: a } of spaces.data) {
    const l = live.get(a.roomGlobalIdentifier) || {};
    const pct = l.status && l.status !== "unknown" ? l.occupancyPercentage ?? null : null;
    add(spacesBy, a.building, { ...a, pct, livePct: pct, liveOpen: openingStatus(a.hours || [], a.has24HourAccess).open,
      hours: a.hours || [], has24h: !!a.has24HourAccess, tr: tr?.spaces?.[a.roomGlobalIdentifier] });
  }
  // UZH sensors say open (a count) or closed; the Zentralbibliothek's hours decide (as in the list)
  for (const u of uzh.spaces) add(spacesBy, u.building, { ...u, livePct: u.pct, liveOpen: u.closed ? false : (u.pct != null && !u.hours?.length) || openingStatus(u.hours, false).open,
    hours: u.hours || [], has24h: false, tr: tr?.spaces?.[`uzh:${u.title}`] });
  // ---- free rooms, same rules as the list (roomStatus: free until / free from, closed outside 07–21)
  for (const r of roomData.rooms) add(rooms, r.building, { ...r });
  byBuilding = spacesBy; roomsBy = rooms; trMeta = tr; loadedAt = Date.now();
}
try {
  useData(await loading);
} catch (e) { fail("Couldn't load the data. Please reload."); throw e; }

// ---- the day the map shows (the day picker): today, or one of the next 6 days at the same time of day
// (outside 8:00–18:00 then: at 10:00). Today: live numbers; another day: the usual level then, and that day's bookings.
let dayOff = 0;
function dayAt() {
  const d = new Date();
  if (!dayOff) return d;
  d.setDate(d.getDate() + dayOff);
  if (d.getHours() < 8 || d.getHours() >= 18) d.setHours(10, 0, 0, 0);
  return d;
}
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function applyDay() {
  const at = dayAt();
  for (const xs of byBuilding.values()) for (const s of xs) {
    s.open = dayOff ? (s.hours?.length || s.has24h ? openingStatus(s.hours, s.has24h, at).open : null) : s.liveOpen;
    s.pct = dayOff ? (s.open === false ? null : usualNow(s)) : s.livePct;
  }
  for (const xs of roomsBy.values()) for (const r of xs) r.status = roomStatus(r.busy, at);
}
// How full a space usually is at this hour on this weekday (the Trends tab's numbers), for the popups
function usualNow(s) {
  if (!trMeta?.current) return null; // between periods: no fair comparison
  const d = dayAt(), wd = (d.getDay() + 6) % 7;
  return wd < 5 && d.getHours() >= 7 && d.getHours() <= 21 ? usual(s, period(trMeta, {}), wd, d.getHours()) : null;
}

// A popup row: name | status on top, seats | type (or a warning) below. Long text is cut with "…", never overlaps.
const row = (name, status, bottomLeft, bottomRight) =>
  `<li><div class="r1">${name}${status}</div>${bottomLeft || bottomRight ? `<div class="r2">${bottomLeft}${bottomRight}</div>` : ""}</li>`;
const seatsText = (n, u = null) => `<small class="seats">${[Number(n) ? `${n} seats` : "", u != null ? `usually ${u}% now` : ""].filter(Boolean).join(" · ")}</small>`;

// Favourites, starred in the list ("favs" in localStorage, JSON like the list's store): a building with a favourite
// that has space gets a gold pin, and in its popup those favourites come first, with a gold star.
const favs = new Set(readLS("favs", []));
const spaceFav = (s) => favs.has(`space:${s.title}`), roomFav = (r) => favs.has(`room:${roomTitle(r)}`);
const spaceHasSpace = (s) => s.open !== false && !(s.pct >= 100), roomHasSpace = (r) => r.status.free;
const star = (on) => on ? `<span class="star" aria-label="favourite">★</span>` : "";
// favourites with space first, everything else in its usual order (sort is stable)
const favsFirst = (xs, fav, ok) => [...xs].sort((a, b) => (fav(b) && ok(b)) - (fav(a) && ok(a)));

// One pin per building: [colour level, text after the code, popup rows, gold?]
function spacesPin(xs) {
  const known = xs.filter((s) => s.open !== false && s.pct != null).map((s) => s.pct);
  const best = known.length ? Math.min(...known) : null;
  return [occupancyLevel(best), best != null ? ` · ${best}%` : "", best != null ? 100 - best : -1, favsFirst(xs, spaceFav, spaceHasSpace).map((s) => row(
    `<a href="./#space=${esc(encodeURIComponent(s.title))}" title="${esc(s.title)}">${star(spaceFav(s))}${esc(s.title)}</a>`,
    `<b class="${s.open === false ? "high" : occupancyLevel(s.pct)}">${s.open === false ? "Closed" : s.pct == null ? "? unknown" : `${dayOff ? "~" : ""}${s.pct}%`}</b>`,
    seatsText(s.seats, dayOff ? null : usualNow(s)), s.description ? `<small title="${esc(s.description)}">${esc(s.description)}</small>` : "")),
    xs.some((s) => spaceFav(s) && spaceHasSpace(s))];
}
// ---- mensas (data/menus.json), one pin per building: open now or not, how full (where ETH counts it, mensa.js
// MENSA_SPACE), your ♥ dishes on the day the Mensa tab shows; a mensa's name opens its dishes (./#mensa=<name>)
function mensasBy() {
  const out = new Map();
  for (const m of Object.values(menus?.mensas || {})) {
    if (!BUILDINGS[m.building]) continue;
    const list = out.get(m.building) ?? out.set(m.building, []).get(m.building);
    const e = list.find((x) => x.name === m.name) ?? (list.push({ name: m.name, uni: m.uni, ms: [] }), list[list.length - 1]);
    e.ms.push(m);
  }
  return out;
}
const spaceByTitle = (t) => { for (const xs of byBuilding.values()) for (const s of xs) if (s.title === t) return s; return null; };
const dayShort = (s) => new Date(`${s}T12:00`).toLocaleDateString("en-GB", { weekday: "short" });
const group = readLS("priceGroup", 0);
function mensaPin(xs) {
  const at = dayAt(), day = isoOf(at), date = dayOff ? day : null;
  let anyOpen = false, best = null;
  const rows = xs.map((m) => {
    m.hours = m.ms.map((x) => [x.meal, hoursOn(x, day)]);
    // today: open right now; another day: open that day
    const open = m.hours.some(([, h]) => h && (dayOff ? true : mensaOpen(h))), s = MENSA_SPACE[m.name] && spaceByTitle(MENSA_SPACE[m.name]);
    const pct = open && s?.pct != null ? s.pct : null;
    anyOpen ||= open; if (pct != null) best = best == null ? pct : Math.min(best, pct);
    const dishes = dishesAt(menus, m.name, date);
    const status = pct != null ? `<b class="${occupancyLevel(pct)}">${pct}% · ${busyWord(pct)}</b>` : `<b class="${open ? "low" : "unknown"}">${open ? "Open" : "Closed"}</b>`;
    return `<li><div class="r1"><a href="./#mensa=${esc(encodeURIComponent(m.name))}" title="Today's dishes at ${esc(m.name)}">${esc(m.name)}</a>${status}</div>
      <div class="r2"><small>${m.hours.some(([, h]) => h) ? m.hours.filter(([, h]) => h).map(([meal, h]) => `${meal === "dinner" ? "dinner" : "lunch"} ${esc(h)}`).join(" · ") : `closed ${dayOff ? dayShort(day) : "today"}`}</small></div>
      ${dishes.length ? `<div class="mcards">${dishes.map((d) => miniCard(d, menus, group)).join("")}</div>${dishes[0].date !== day ? `<small class="when">Dishes of ${dayShort(dishes[0].date)}</small>` : ""}` : ""}</li>`;
  });
  // your ♥ dish here (the first): its photo above the pin; tapped, its window in the list
  const fav = xs.flatMap((m) => favsAt(menus, m.name, date))[0];
  // the label: the mensa's name when the building has just one ("Clausiusbar"), else the building ("HG")
  return [best != null ? occupancyLevel(best) : anyOpen ? "mensa" : "unknown", best != null ? ` · ${best}%` : anyOpen && !dayOff ? " · open" : "",
    (anyOpen ? 100 : 0) + xs.length, rows, false, fav, xs.length === 1 ? xs[0].name : null];
}
function roomsPin(xs) {
  const free = xs.filter((r) => r.status.free).length, closed = xs.every((r) => r.status.closed);
  const label = (st) => st.closed ? ["Closed", "unknown"] : st.free ? [`free until ${hhmm(st.until)}`, "low"]
    : st.nextFree ? [`free from ${hhmm(st.nextFree)}`, "high"] : ["busy all day", "high"];
  const rows = favsFirst([...xs].sort((a, b) => b.status.free - a.status.free), roomFav, roomHasSpace).map((r) => {
    const [text, lvl] = label(r.status), left = shortStay(r.status, dayAt());
    const warn = left == null ? "" : `<small class="warn">⚠ only ${left} min left</small>`;
    return row(`<span title="${esc(roomTitle(r))}">${star(roomFav(r))}${esc(roomTitle(r))}</span>`, `<b class="${lvl}">${text}</b>`, seatsText(r.seats), warn);
  });
  return [closed ? "unknown" : free ? "low" : "high", closed ? "" : ` · ${free} free`, free, rows, xs.some((r) => roomFav(r) && roomHasSpace(r))];
}

// Pins that would overlap on screen: the most useful one keeps its label, the others shrink to a dot.
let queued = false;
function declutter() {
  queued = false;
  const placed = [];
  for (const m of [...markers].sort((a, b) => b.prio - a.prio)) {
    const p = map.project(m.getLngLat()), box = [p.x - m.w / 2 - 4, p.y - (m.dish ? 124 : 70), p.x + m.w / 2 + 4, p.y - 28];
    const hit = placed.some((o) => box[0] < o[2] && o[0] < box[2] && box[1] < o[3] && o[1] < box[3]);
    m.getElement().classList.toggle("dot", hit);
    if (!hit) placed.push(box);
  }
}
const queueDeclutter = () => { if (!queued) { queued = true; requestAnimationFrame(declutter); } };

// opens on the list's tab (map.html#rooms), and the list follows a switch made here
let mode = ["rooms", "mensa"].includes(hashMode) ? hashMode : "spaces", markers = [];
// ETH / UZH / Both: the same choice as the list ("uni" in localStorage, JSON like the list's store)
let uni = (() => { try { return JSON.parse(localStorage.getItem("uni")) || "both"; } catch { return "both"; } })();
function showPins() {
  // a popup that is open stays open over a refresh (its building's new pin opens it again)
  const was = markers.find((m) => m.getPopup()?.isOpen())?.b;
  for (const m of markers) m.remove();
  applyDay();
  const src = mode === "mensa" ? [...mensasBy()].map(([b, xs]) => [b, xs.filter((m) => uni === "both" || m.uni === uni)]).filter(([, xs]) => xs.length)
    : [...(mode === "spaces" ? byBuilding : roomsBy)].filter(([b]) => uni === "both" || uniOf(b) === uni);
  markers = src.map(([b, xs]) => {
    const [level, text, prio, rows, gold, dish, label] = (mode === "spaces" ? spacesPin : mode === "mensa" ? mensaPin : roomsPin)(xs);
    const el = document.createElement("div");
    el.className = `pin ${level}${gold ? " gold" : ""}${dish ? " hasdish" : ""}`; // not "fav": style.css (loaded here too) styles .fav for the list's star button
    el.innerHTML = `<span>${gold ? '<b class="star">★</b>' : ""}${esc(label || b)}${text}</span><i></i><em></em>${dish
      ? `<a class="pdish" href="./#dish=${esc(encodeURIComponent(dishId(dish)))}" title="♥ ${esc(dish.name)}" aria-label="♥ ${esc(dish.name)}">${photo(dish, "pdimg")}</a>` : ""}`;
    el.querySelector(".pdish")?.addEventListener("click", (e) => e.stopPropagation()); // the dish, not the popup
    const [lat, lon] = BUILDINGS[b];
    const all = mode === "spaces" && roomsBy.has(b) ? `<button class="all" data-all="${esc(b)}">See all (+${roomsBy.get(b).length} rooms)</button>` : "";
    const popup = new maplibregl.Popup({ offset: dish ? 112 : 56, maxWidth: mode === "mensa" ? "min(350px, 92vw)" : "min(320px, 88vw)" }).setHTML(
      `<div class="pop"><h3>${buildingLabel(esc(b))} · ${uniOf(b).toUpperCase()} ${campusOf(b)}</h3><ul>${rows.join("")}</ul>
       ${all}<a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${lat},${lon}">Directions</a></div>`);
    // tapping a pin also brings the building to the middle, so the popup is never cut off
    el.addEventListener("click", () => map.easeTo({ center: [lon, lat], offset: [0, 120], duration: 500 }));
    const m = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([lon, lat]).setPopup(popup).addTo(map);
    return Object.assign(m, { b, dish: !!dish, prio: gold || dish ? 1000 + prio : prio, w: el.firstChild.offsetWidth }); // gold pins keep their label first
  });
  declutter();
  if (was) markers.find((m) => m.b === was)?.togglePopup();
  for (const c of document.querySelectorAll("[data-mode]")) c.setAttribute("aria-pressed", c.dataset.mode === mode);
  for (const c of document.querySelectorAll("[data-uni]")) c.setAttribute("aria-pressed", c.dataset.uni === uni);
  // campus buttons of the chosen university only (data-for: who has buildings there)
  for (const c of document.querySelectorAll("[data-for]")) c.hidden = uni !== "both" && !c.dataset.for.includes(uni);
}

function setStyle(name) {
  current = name;
  map.easeTo({ pitch: STYLES[name], bearing: STYLES[name] ? -25 : 0 });
  document.getElementById("tilt").setAttribute("aria-pressed", name === "3D");
}
// light or dark map, following the phone/computer setting, switched live
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyPalette(map, systemPalette()));
map.on("move", queueDeclutter);

const bar = document.getElementById("styles");
bar.innerHTML = `<a href="./" class="back" aria-label="Back to the list"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></a>
  <div class="seg" role="group" aria-label="Show"><button data-mode="spaces"><span class="lg">Libraries &amp; lounges</span><span class="sm">Libraries</span></button><button data-mode="rooms"><span class="lg">Empty classrooms</span><span class="sm">Rooms</span></button><button data-mode="mensa">Mensas</button></div>
  <div class="seg" role="group" aria-label="University"><button data-uni="eth">ETH</button><button data-uni="uzh">UZH</button><button data-uni="both">Both</button></div>
  <select id="mapday" class="daysel" aria-label="Day">${Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    return `<option value="${i}">${i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })}</option>`;
  }).join("")}</select>`;
// the day picker: another day shows that day's bookings, usual levels and menus (see dayAt)
document.getElementById("mapday").addEventListener("change", (e) => { dayOff = +e.target.value; showPins(); });
bar.addEventListener("click", (e) => {
  const u = e.target.closest("[data-uni]");
  if (u) {
    uni = u.dataset.uni; showPins();
    try { localStorage.setItem("uni", JSON.stringify(uni)); } catch {}
    return;
  }
  const c = e.target.closest("[data-mode]"); if (!c) return;
  mode = c.dataset.mode; showPins();
  history.replaceState(null, "", `#${mode}`);
  try { localStorage.setItem("tab", JSON.stringify(mode)); } catch {}
});
showPins();
// opened on one building (map.html#spaces@HG): its popup open (it may hold no pin for this mode: then nothing)
const openFocus = () => { const m = markers.find((x) => x.b === focus); if (!m) return; map.jumpTo({ center: m.getLngLat(), offset: [0, 170] }); m.togglePopup(); };
if (focus) openFocus();
// the mensas come with the menus (the Mensa tab's file)
getJSON("data/menus.json").then((m) => {
  menus = m;
  if (mode !== "mensa") return;
  showPins();
  if (focus) openFocus();
}).catch(() => {});
// favourites: starred in the list (maybe in another tab since) or on another device (site/sync.js)
const readFavs = () => { favs.clear(); for (const k of readLS("favs", [])) favs.add(k); };
pullFavs().then((changed) => { if (changed) { readFavs(); showPins(); } }).catch(() => {});

// Fresh numbers every minute while the map is in front, and at once when you come back to it after a while.
// Only the pins change: the camera stays where you are, and an open popup stays open.
async function refresh() {
  try { useData(await fetchAll()); } catch { return; } // offline: keep the pins you have
  await pullFavs().catch(() => {});
  readFavs(); showPins();
}
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - loadedAt > 60000) refresh(); });
// "See all" in a study-spaces popup: append that building's rooms below its spaces
map.getContainer().addEventListener("click", (e) => {
  const btn = e.target.closest("[data-all]"); if (!btn) return;
  btn.closest(".pop").querySelector("ul").insertAdjacentHTML("beforeend", `<li class="sub">Rooms</li>${roomsPin(roomsBy.get(btn.dataset.all))[3].join("")}`);
  btn.remove();
});

// the home campus (set in the list's footer) gets a house icon
for (const c of document.querySelectorAll("[data-go]")) if (CAMPUS_VIEW[home] === c.dataset.go) c.insertAdjacentHTML("afterbegin", HOME_ICON);
document.getElementById("campus").addEventListener("click", (e) => {
  if (e.target.closest("#tilt")) return setStyle(current === "3D" ? "Flat" : "3D");
  // minZoom 14: the flight stays on the z14 tiles every campus view uses, instead of zooming out to a
  // city's worth of z13 tiles that are still loading (white gaps, half-drawn buildings)
  const c = e.target.closest("[data-go]"); if (c) map.flyTo({ ...VIEWS[c.dataset.go], minZoom: 14, pitch: STYLES[current], bearing: STYLES[current] ? -25 : 0 });
});

// a dish photo that doesn't load: the plain tile instead of a broken image
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t instanceof HTMLImageElement && t.classList.contains("dishimg")) t.outerHTML = noPhoto([...t.classList].filter((c) => c !== "dishimg").join(" "));
}, true);
