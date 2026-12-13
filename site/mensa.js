// The Mensa tab: today's dishes with photos, the whole week sorted by price, your rated dishes, and one dish's window.
// Data: data/menus.json and data/menu_history.json (scripts/fetch_menus.py); the food trucks on campus from
// data/foodtrucks.json (scripts/fetch_foodtrucks.py). Ratings and ♥ live on this device, for the dish at every mensa
// (localStorage "dishes": {dish key: {r: 1–5, fav: true, name}}) or only at one ("dishesAt": {"key@Mensa name":
// {r, fav, name, at}}); "dishSplit": ["keyA|keyB"] for "Not the same". The tab's hide filters are app.js's
// "mensaHide" (TAGS each 1 = only these, -1 = hide them; words, min, max), passed in as ctx.hide.
import { esc, distance, walkMinutes, BUILDINGS, occupancyLevel } from "./logic.js";

const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const GROUPS = ["Student", "Staff", "External"];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayName = (s) => WEEKDAYS[(new Date(`${s}T12:00`).getDay() + 6) % 7];
const dateLabel = (s) => { const d = new Date(`${s}T12:00`); return `${dayName(s)} ${d.getDate()}.${d.getMonth() + 1}.`; };
// "today", "tomorrow" or "Thu 17.12."
const whenLabel = (s) => { const t = new Date(); const tm = new Date(t); tm.setDate(t.getDate() + 1); return s === iso(t) ? "today" : s === iso(tm) ? "tomorrow" : dateLabel(s); };
// Monday of the week a date is in
const mondayOf = (s) => { const d = new Date(`${s}T12:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };

// ---- the same dish under another name: keys are sorted words (fetch_menus.py dish_key)
const VEG_TAGS = new Set(["vegi", "vegan", "vegetarisch"]);
const tokens = (k) => new Set(String(k || "").split(" ").filter(Boolean));
const nameTokens = (k) => {
  const s = tokens(k);
  for (const v of VEG_TAGS) s.delete(v);
  return s;
};
export function similarity(a, b) {
  const A = a instanceof Set ? a : tokens(a), B = b instanceof Set ? b : tokens(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const t of A) if (B.has(t)) both++;
  return both / (A.size + B.size - both);
}
const splits = () => new Set(read("dishSplit", []));
const apart = (a, b) => { const s = splits(); return s.has(`${a}|${b}`) || s.has(`${b}|${a}`); };
// Same dish: the same key, or 2/3 of the dish-name words in common (or one name's words all in the other's, 2 or more
// name words), excluding dietary tags (vegi/vegan) so a 1-word dish like "Spätzli vegi" never matches "Spinat Spätzli vegi".
export function sameDish(a, b) {
  if (a === b) return true;
  if (!a || !b || apart(a, b)) return false;
  const ta = tokens(a), tb = tokens(b);
  // the meat and the vegetarian version are two dishes (fetch_menus.py adds "vegi"/"vegan" to the key)
  if (["vegi", "vegan"].some((v) => ta.has(v) !== tb.has(v))) return false;
  const A = nameTokens(a), B = nameTokens(b), [small, big] = A.size <= B.size ? [A, B] : [B, A];
  if (!small.size) return false;
  return similarity(A, B) >= 0.66 || (small.size >= 2 && [...small].every((t) => big.has(t)));
}

// ---- your ratings and favourite dishes
export const mine = () => read("dishes", {});
// The stored entry for a dish: its own key, else a dish it is the same as.
export function myEntry(key) {
  const all = mine();
  if (all[key]) return [key, all[key]];
  for (const [k, v] of Object.entries(all)) if (sameDish(k, key)) return [k, v];
  return [key, null];
}
export function setMine(key, name, change) {
  const all = mine(), [k] = myEntry(key), cur = all[k] || { name };
  const next = { ...cur, ...change, name: cur.name || name };
  if (!next.r && !next.fav) delete all[k]; else all[k] = next;
  write("dishes", all);
}
export function notSame(a, b) { write("dishSplit", [...splits(), `${a}|${b}`]); }

// ---- ♥ and stars for one mensa only: kept under "key@Mensa name", found under other names too (at that mensa)
const mineAt = () => read("dishesAt", {});
const atOf = (d, data) => data?.mensas?.[d.m]?.name || d.m;
function myEntryAt(key, at) {
  const all = mineAt(), id = `${key}@${at}`;
  if (all[id]) return [id, all[id]];
  for (const [k, v] of Object.entries(all)) if (v.at === at && sameDish(k.slice(0, k.lastIndexOf("@")), key)) return [k, v];
  return [id, null];
}
// What you said about this dish at its mensa: ♥ and stars, each with its scope, "here" (only this mensa) or "all"
// (every mensa, also under similar names). The one kept for this mensa wins.
export function mineFor(d, data) {
  const at = atOf(d, data), [gk, g] = myEntry(d.key), [, l] = myEntryAt(d.key, at);
  return {
    at, fav: !!(l?.fav || g?.fav), favScope: l?.fav ? "here" : g?.fav ? "all" : null,
    r: l?.r || g?.r || 0, rScope: l?.r ? "here" : g?.r ? "all" : null,
    from: !l?.r && g?.r && gk !== d.key ? g.name : null, // the rating came from the dish under another name
  };
}
// Set ♥ (true) or stars (1–5) for this mensa only ("here") or every mensa ("all"), and take it away from the other
// scope; value null takes it away from both.
export function setFor(d, data, field, value, scope) {
  const at = atOf(d, data), all = mineAt(), [lk, l] = myEntryAt(d.key, at);
  const local = { ...(l || { name: d.name, at }) };
  if (value && scope === "here") local[field] = value; else delete local[field];
  if (local.fav || local.r) all[lk] = local; else delete all[lk];
  write("dishesAt", all);
  setMine(d.key, d.name, { [field]: value && scope === "all" ? value : field === "fav" ? false : 0 });
}

// ---- how full a mensa is: the mensas whose seating is one of ETH's counted study spaces (the same live feed)
export const MENSA_SPACE = { "FUSION meal": "HCI F 5", "food market": "HPR D 70.2" };
export const busyWord = (p) => ({ low: "quiet", medium: "busy", high: "full" })[occupancyLevel(p)] || "";
// "35% · quiet", coloured; ctx.occ: {mensa name: {pct, best, bestPct}} (app.js)
export const occHtml = (o) => o?.pct != null ? `<b class="occ ${occupancyLevel(o.pct)}">${o.pct}% · ${busyWord(o.pct)}</b>` : "";

// ---- what a dish is: vegan, vegetarian, or which meat (from its name and description; fish also from allergens)
const MEAT = {
  beef: /rind|beef|kalb|veal|b(?:oe|œ)uf|angus|wagyu|entrec[oô]te|bolognese|con carne|hohrücken|tafelspitz|siedfleisch|carpaccio|brisket|saltimbocca|cevapcici|gehackt|hackbraten|hacktätschli|\bhack\b/i,
  pork: /schwein|pork|speck|schinken|bacon|salami|chorizo|prosciutto|porchetta|coppa|cervelat|carbonara|pancetta|wurst|wienerli|cordon.?bleu|spareribs|kassler|landjäger|saucisse|schüblig|fleischkäse|hot dog|krustenbraten|brät/i,
  poultry: /huhn|hühn|hähnchen|poulet|c(?:h)?icken|truthahn|trute|turkey|\bente\b|duck|geflügel|pollo|\bpute|nugget/i,
  game: /lamm|lamb|\bwild\b|hirsch|\breh(?:pfeffer|rücken|ragout|schnitzel|entrecôte)?\b|gämse|gitzi|zicklein|ziege|kaninchen|pferd|venison|\bmutton\b/i,
  fish: /fisch|fish|lachs|salmon|thon|tuna|kabeljau|dorsch|\bcod\b|zander|forelle|trout|egli|pangasius|shrimp|crevett|garnel|prawn|meeresfrücht|seafood|calamar|tintenfisch|saibling|hering|sardin|makrele|dorade|wolfsbarsch|felchen|scampi|muschel|sushi(?!reis)|ceviche|seehecht|rotbarsch|tilapia|bacalao/i,
};
const SEA = ["Fisch", "Krebstiere", "Weichtiere", "Fish", "Crustaceans", "Molluscs"];
export const MEATS = ["beef", "pork", "poultry", "game", "fish"];
const meatCache = new WeakMap();
// "beef", "pork", "poultry", "fish" in a dish with meat (none: vegetarian, vegan, or not told)
export function meatOf(d) {
  if (d.veg) return [];
  if (meatCache.has(d)) return meatCache.get(d);
  // the declaration ("Schwein CH", "Rind (Schweiz)", "Fisch: Zucht (Vietnam)") when it names the animal, else the
  // name and description ("Wildschwein-Entrecôte" is game: the declaration says "Wild")
  const decl = MEATS.filter((k) => MEAT[k].test(d.orig || ""));
  if (decl.length) { meatCache.set(d, decl); return decl; }
  const t = `${d.name} ${d.desc || ""}`;
  let m = MEATS.filter((k) => MEAT[k].test(t));
  if (/burger/i.test(t) && !m.some((k) => k === "poultry" || k === "fish")) m = [...new Set(["beef", ...m])];
  if (!m.length && d.allerg?.some((a) => SEA.includes(a))) m = ["fish"];
  meatCache.set(d, m);
  return m;
}
export const TAG_LABEL = { vegan: "Vegan", vegi: "Vegetarian", beef: "Beef", pork: "Pork", poultry: "Poultry", game: "Lamb & game", fish: "Fish",
  soup: "Soups", dessert: "Desserts", buffet: "Buffets (per 100 g)", trucks: "Food trucks" };
const SHORT = { vegi: "Vegi", game: "Lamb/game" };
// the coloured labels on a dish: Vegan / Vegi, or its meats
export const dietTags = (d) => (d.veg === 2 ? ["vegan"] : d.veg === 1 ? ["vegi"] : meatOf(d));
const tagsHtml = (d, cls = "ftags") => { const t = dietTags(d); return t.length ? `<span class="${cls}">${t.map((k) => `<span class="ftag t-${k}">${SHORT[k] || TAG_LABEL[k]}</span>`).join("")}</span>` : ""; };

// ---- the filters (Filters): each tag 1 (only these) or -1 (hide them); words to hide, a price range; and the meal
export const DIET = ["vegan", "vegi", ...MEATS], KIND = ["soup", "dessert", "buffet"], TAGS = [...DIET, ...KIND, "trucks"];
const SOUP = /supp|soup|5uppe/i;
const DESSERT = /dessert|mousse|flan|chöpfli|smoothie|pudding|tiramisu|panna cotta|glace|gelato|muffin|kuchen/i;
const num = (v) => (v === "" || v == null || Number.isNaN(+v) ? null : +v);
export const tri = (v) => (v === true || v === -1 ? -1 : v === 1 ? 1 : 0); // true: an older "hide"
export const hideWords = (s) => String(s || "").toLowerCase().split(/[,;\n]+/).map((w) => w.trim()).filter(Boolean);
function is(d, k, out) {
  if (k === "vegan") return d.veg === 2;
  if (k === "vegi") return out ? d.veg === 1 : d.veg >= 1; // only vegetarian: vegan too; hide vegetarian: vegan stays
  if (k === "soup") return SOUP.test(d.name) || SOUP.test(d.line || "");
  if (k === "dessert") return DESSERT.test(d.name) || DESSERT.test(d.line || "");
  if (k === "buffet") return !!d.per;
  return meatOf(d).includes(k);
}
// A dish the filters take out: a tag hidden, not one of the "only" tags (of its kind: food, or soup/dessert/buffet),
// "only food trucks", words, outside the price range
export function hiddenDish(d, ctx) {
  const h = ctx.hide || {};
  if (tri(h.trucks) === 1) return true;
  for (const k of [...DIET, ...KIND]) if (tri(h[k]) === -1 && is(d, k, true)) return true;
  for (const group of [DIET, KIND]) {
    const only = group.filter((k) => tri(h[k]) === 1);
    if (only.length && !only.some((k) => is(d, k, false))) return true;
  }
  const words = hideWords(h.words);
  if (words.length && [d.name, d.desc, d.line].some((x) => x && words.some((w) => x.toLowerCase().includes(w)))) return true;
  const p = price(d, ctx.group), min = num(h.min), max = num(h.max);
  if (min != null && (p == null || p < min)) return true;
  if (max != null && (p == null || p > max)) return true;
  return false;
}
// Filters → Mensas: {name: 1 only these, -1 hide}
const mensaOut = (name, mx) => { const v = mx || {}, only = Object.keys(v).filter((k) => v[k] === 1);
  return v[name] === -1 || (only.length > 0 && !only.includes(name)); };
// How many filters are on (the Filters button's count)
export const hideCount = (h = {}) => TAGS.filter((k) => tri(h[k])).length + Object.values(h.mx || {}).filter(Boolean).length
  + (hideWords(h.words).length ? 1 : 0) + (num(h.min) != null || num(h.max) != null ? 1 : 0);
// the price slider's ends: the cheapest and the dearest plate for this group (buffets by weight left out)
export function priceRange(data, g) {
  let lo = Infinity, hi = 0;
  // only the group's own price: a mensa with one price for all (the Dozentenfoyer) doesn't stretch the others' range
  for (const d of data?.dishes || []) {
    const v = d.per || d.p?.filter((x) => x != null).length < 2 ? null : d.p?.[g];
    if (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  }
  return hi ? [Math.floor(lo * 2) / 2, Math.ceil(hi * 2) / 2] : [0, 20];
}
// The meals a view shows. pick: null (auto: Today lunch, or dinner after 14:30; the other views both), "lunch",
// "dinner" or "both".
export function mealsFor(view, data, day, pick) {
  if (pick === "lunch" || pick === "dinner") return [pick];
  if (pick === "both") return ["lunch", "dinner"];
  return view === "today" ? [autoMeal(data, day)] : ["lunch", "dinner"];
}

// ---- which day and meal the Today view shows
export function showDay(data, now = new Date()) {
  const dates = [...new Set((data?.dishes || []).map((d) => d.date))].sort();
  const today = iso(now);
  return dates.find((d) => d >= today) || today; // the weekend: the next day with menus (Monday)
}
export function autoMeal(data, day, now = new Date()) {
  const dinner = data?.dishes?.some((d) => d.date === day && d.meal === "dinner");
  return dinner && day === iso(now) && now.getHours() * 60 + now.getMinutes() >= 14 * 60 + 30 ? "dinner" : "lunch";
}

// The dishes after the tab's filters: uni, campus chips, vegi/vegan only, the hide filters, search, ♥ only.
export function filtered(data, ui, f) {
  return (data?.dishes || []).filter((d) => {
    const m = data.mensas[d.m];
    if (!m || (f.uni !== "both" && m.uni !== f.uni)) return false;
    if (f.campuses.length && !f.campuses.includes(m.campus)) return false;
    if (f.one ? m.name !== f.one : mensaOut(m.name, f.hide?.mx)) return false;
    if (f.q && ![d.name, d.desc, m.name, d.line].some((s) => s && s.toLowerCase().includes(f.q))) return false;
    if (hiddenDish(d, f)) return false;
    if (ui.favOnly && !mineFor(d, data).fav) return false;
    return true;
  });
}

const price = (d, g) => d.p?.[g] ?? d.p?.find((x) => x != null) ?? null;
const fmt = (v) => (v == null ? "–" : v.toFixed(2));
const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);
function mensaDist(m, pos) {
  const c = m && BUILDINGS[m.building];
  return pos && c ? distance(pos, c) : null;
}
export function sortDishes(list, data, ui, ctx) {
  const g = ctx.group, home = ctx.home;
  // a buffet by weight, or anything under CHF 4 (a side, a soup: a plate costs more), after the full meals
  const p = (d) => { const v = price(d, g) ?? 999; return v + (d.per || v < 4 ? 1000 : 0); };
  const pDesc = (d) => price(d, g) ?? -1;
  const r = (d) => mineFor(d, data).r;
  const far = (d) => { const m = data.mensas[d.m], x = mensaDist(m, ctx.pos); return x ?? (m?.campus === home ? 0 : 1e6); };
  const by = {
    price: (a, b) => p(a) - p(b),
    price_desc: (a, b) => pDesc(b) - pDesc(a),
    rating: (a, b) => r(b) - r(a) || p(a) - p(b),
    nearest: (a, b) => far(a) - far(b) || p(a) - p(b),
  }[ui.sort] || ((a, b) => p(a) - p(b));
  return [...list].sort(by);
}

// ---- food trucks (data/foodtrucks.json): what they serve, where and when; no menus or prices are published
const mins = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
// The visits after the tab's filters: uni, campus chips, search (♥ only: none, trucks can't be ♥ yet)
export function truckVisits(ft, ui, f) {
  const h = f.hide || {};
  if (!ft?.visits || ui.favOnly || f.one || tri(h.trucks) === -1 || KIND.some((k) => tri(h[k]) === 1)
    || (tri(h.trucks) !== 1 && Object.values(h.mx || {}).includes(1))) return []; // only some mensas: no trucks
  const words = hideWords(h.words), only = DIET.filter((k) => tri(h[k]) === 1);
  const veg = only.length && only.every((k) => k === "vegan" || k === "vegi"); // meat: trucks don't say
  return ft.visits.filter((v) => {
    const p = ft.places?.[v.place], t = ft.trucks?.[v.t];
    if (!p || !t) return false;
    if (f.uni !== "both" && p.uni !== "both" && p.uni !== f.uni) return false; // the Zentralbibliothek: both
    if (f.campuses.length && !f.campuses.includes(p.campus)) return false;
    // vegi/vegan: the trucks that say they have such dishes (the API's food tags)
    if (veg && !only.some((k) => t.tags?.some((x) => x === "vegan" || (k === "vegi" && x === "vegetarian")))) return false;
    if (f.q && ![t.name, t.what, t.about, p.name, v.where].some((s) => s && s.toLowerCase().includes(f.q))) return false;
    if (words.length && [t.name, t.what].some((s) => s && words.some((w) => s.toLowerCase().includes(w)))) return false;
    return true;
  });
}
// walking distance: from the truck's own position when the API gave one, else the place's building
const visitDist = (v, p, pos) => (pos && v.pos ? distance(pos, v.pos) : mensaDist(p, pos));
// "open until 14:00", "11:30–14:00", "was here 11:00–14:00" (today, after it left), "sold out"
export function truckStatus(v, now = new Date()) {
  if (v.sold) return { open: false, over: true, text: "sold out" };
  if (v.date !== iso(now)) return { open: false, over: false, text: `${v.from}–${v.to}` };
  const n = now.getHours() * 60 + now.getMinutes();
  if (n >= mins(v.to)) return { open: false, over: true, text: `was here ${v.from}–${v.to}` };
  if (n >= mins(v.from)) return { open: true, over: false, text: `open until ${v.to}` };
  return { open: false, over: false, text: `${v.from}–${v.to}` };
}
// open now first, then by start time, the ones that left already last; nearest first among the same
function sortVisits(list, ft, ctx) {
  const rank = (v) => { const s = truckStatus(v); return s.open ? 0 : s.over ? 2 : 1; };
  const far = (v) => visitDist(v, ft.places[v.place], ctx.pos) ?? 0;
  return [...list].sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || mins(a.from) - mins(b.from) || far(a) - far(b));
}
const TRUCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 16V6h12v10M14 9h4l4 4v3h-8M2 16h1m4 0h7m4 0h1"/><circle cx="5" cy="17" r="2"/><circle cx="18" cy="17" r="2"/></svg>`;
const truckImg = (t, cls) => (t.photos?.[0] || t.logo)
  ? `<img class="${cls} dishimg" src="${esc(t.photos?.[0] || t.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
  : `<span class="${cls} nophoto">${TRUCK}</span>`;
const vid = (v) => `${esc(v.t)}|${esc(v.date)}|${esc(v.from)}`;

function truckCard(v, ft, ctx) {
  const t = ft.trucks[v.t], p = ft.places[v.place], st = truckStatus(v), dist = visitDist(v, p, ctx.pos);
  return `<button type="button" class="dish truck${st.over ? " over" : ""}" data-truck="${vid(v)}">
    <span class="dphoto">${truckImg(t, "dimg")}<span class="dbadge truckb">Food truck</span>${t.logo && t.photos?.length ? `<img class="tlogo dishimg" src="${esc(t.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</span>
    <span class="dbody">
      <span class="dname">${esc(t.name)}</span>
      ${t.what ? `<span class="ddesc">${esc(t.what)}</span>` : ""}
      <span class="dwhere">${esc([p.name, dist != null ? `${walkMinutes(dist)} min` : ""].filter(Boolean).join(" · "))}</span>
      <span class="dfoot"><span class="ttime${st.open ? " soon" : ""}">${esc(st.text)}</span></span>
    </span>
  </button>`;
}
function truckRow(v, ft, withDay) {
  const t = ft.trucks[v.t], p = ft.places[v.place];
  return `<li><button type="button" class="drow" data-truck="${vid(v)}">
    ${truckImg(t, "rimg")}
    <span class="rtext"><b>${esc(t.name)}</b><small>${esc([withDay ? dayName(v.date) : "", p.name, t.what].filter(Boolean).join(" · "))}</small></span>
    <span class="rside"><b class="ttime">${esc(v.from)}–${esc(v.to)}</b><small>food truck</small></span>
  </button></li>`;
}
// Today: a row of cards above the mensas' dishes. This week: a list above the dishes (it folds away, and stays so).
function trucksToday(ft, ui, ctx, day) {
  const list = sortVisits(truckVisits(ft, ui, ctx).filter((v) => v.date === day), ft, ctx);
  if (!list.length) return "";
  return `<section class="trucks"><p class="mhead">Food trucks · ${list.length} ${day === iso(new Date()) ? "today" : `on ${dateLabel(day)}`}</p>
    <div class="truckrow">${list.map((v) => truckCard(v, ft, ctx)).join("")}</div></section>`;
}
function trucksWeek(ft, ui, ctx, days) {
  const list = sortVisits(truckVisits(ft, ui, ctx).filter((v) => days.includes(v.date)), ft, ctx);
  if (!list.length) return "";
  return `<details class="trucksweek"${read("truckOpen", true) ? " open" : ""}><summary>Food trucks · ${list.length}</summary>
    <ul class="drows">${list.map((v) => truckRow(v, ft, days.length > 1)).join("")}</ul></details>`;
}
export const setTrucksOpen = (on) => write("truckOpen", on);

export const findTruck = (ft, id) => {
  const [t, date, from] = String(id).split("|");
  return ft?.visits?.find((v) => v.t === t && v.date === date && v.from === from);
};
// One truck's window: photos, what it serves, about it, this week's visits on campus, the address on a map.
export function truckHtml(v, ft, ctx) {
  const t = ft.trucks[v.t], p = ft.places[v.place], st = truckStatus(v), now = iso(new Date());
  const all = ft.visits.filter((x) => x.t === v.t && x.date >= now);
  const maps = (a) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}`;
  const photos = (t.photos || []).slice(1);
  return `<div class="dhero truckhero">${truckImg(t, "himg")}</div>
    <div class="dhead">
      <div><h2 id="dishTitle">${esc(t.name)}</h2>
        <p class="sub">Food truck · ${esc(p.name)} · ${dateLabel(v.date)}, ${esc(v.from)}–${esc(v.to)}${st.open ? ` · <b class="soon">open now</b>` : ""}</p></div>
      ${t.logo ? `<img class="tlogo2 dishimg" src="${esc(t.logo)}" alt="" referrerpolicy="no-referrer">` : ""}
    </div>
    ${t.what || t.tags?.length ? `<p class="dprices">${t.what ? `<span class="mine">${esc(t.what)}</span>` : ""}${(t.tags || []).map((x) => `<span class="vtag">${x === "vegan" ? "vegan" : "vegi"} options</span>`).join("")}</p>` : ""}
    ${t.about ? `<p class="ddesc2">${esc(t.about)}</p>` : ""}
    <section><h3>Where</h3><p>${esc(v.where)} · <a href="${esc(maps(v.pos ? v.pos.join(",") : v.where))}" target="_blank" rel="noopener">Map</a></p>
      ${v.note ? `<p class="sub">“${esc(v.note)}”</p>` : ""}${v.sold ? `<p><b class="soldout">Sold out</b></p>` : ""}</section>
    <section><h3>On campus this week</h3><ul class="tvisits">${all.map((x) =>
      `<li${x === v ? ' class="this"' : ""}><b>${whenLabel(x.date)}</b> ${esc(x.from)}–${esc(x.to)} · ${esc(ft.places[x.place]?.name || "")}</li>`).join("")}</ul></section>
    ${photos.length ? `<section><h3>Photos</h3><div class="tphotos">${photos.map((u) => `<img class="dishimg" src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("")}</div></section>` : ""}
    ${t.pay?.length || v.place === "irchel" ? `<section><h3>Pay with</h3><p>${esc([...new Set([...(t.pay || []), ...(v.place === "irchel" ? ["Lunch-Check (every truck at Irchel)"] : [])])].join(", "))}</p></section>` : ""}
    <p class="sub">Menu and prices: at the truck (the plan doesn’t publish them).</p>
    <p><a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.name)} plan on foodtrucks-schweiz.ch</a></p>`;
}

const FORK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 21V3c-2.2 0-4 2.5-4 6v5h4"/></svg>`;
const HEART = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;
const SORT_DESC = { price: "cheapest first", price_desc: "highest price first", rating: "highest rated first", nearest: "nearest first" };
// A photo, or a plain tile with a fork when the mensa has none (or it fails to load, see app.js)
export const photo = (d, cls) => d.img
  ? `<img class="${cls} dishimg" src="${esc(d.img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
  : `<span class="${cls} nophoto">${FORK}</span>`;
export const noPhoto = (cls, truck) => `<span class="${cls} nophoto">${truck ? TRUCK : FORK}</span>`;

// counter names: "Green", "Classic Pot Abend" as they come; "STREET" (all caps) as "Street"
const lineName = (l) => !l ? "" : l.charAt(0).toUpperCase() + (l === l.toUpperCase() ? l.slice(1).toLowerCase() : l.slice(1));

// ♥ and stars: pink/gold for every mensa, violet with "here" for only this mensa
const heartMark = (me) => me.fav ? `<span class="hrt${me.favScope === "here" ? " here" : ""}" title="${me.favScope === "here" ? `♥ only at ${esc(me.at)}` : "♥ at every mensa"}">♥</span> ` : "";
const starsMark = (me, empty = "") => me.r
  ? `<span class="drate${me.r <= 2 ? " low" : ""}${me.rScope === "here" ? " here" : ""}" title="${me.rScope === "here" ? `Your rating only at ${esc(me.at)}` : "Your rating at every mensa"}">${stars(me.r)}${me.rScope === "here" ? `<small class="scopetag">here</small>` : ""}</span>`
  : empty;

// the mensa's name in blue: its building on the map, the mensa's popup open
// the mensa's name in blue: a choice of its building on the map, or all its dishes (app.js openMensaChoice)
const mensaLink = (m) => `<button type="button" class="mlink" data-mlink="${esc(m.name)}" title="${esc(m.name)}: on the map, or all its dishes">${esc(m.name)}</button>`;
function card(d, data, ctx) {
  const m = data.mensas[d.m], me = mineFor(d, data), dist = mensaDist(m, ctx.pos);
  const id = `${esc(d.m)}|${esc(d.date)}|${esc(d.line)}|${esc(d.meal)}`;
  const badge = me.r && me.r <= 2 ? `<span class="dbadge low">Didn’t like it</span>` : "";
  const where = [mensaLink(m), ...[lineName(d.line), d.meal === "dinner" ? "dinner" : "", dist != null ? `${walkMinutes(dist)} min` : ""].filter(Boolean).map(esc), occHtml(ctx.occ?.[m.name])].filter(Boolean).join(" · ");
  const favLabel = me.fav ? (me.favScope === "here" ? `♥ only at ${m.name}: change` : "♥ at every mensa: change") : "Add to favourites";
  return `<article class="dish${me.fav ? " isfav" : ""}${me.favScope === "here" ? " favhere" : ""}" data-dish="${id}">
    <div class="dphoto">${photo(d, "dimg")}${badge}${me.favScope === "here" ? `<span class="dbadge here">${HEART}only here</span>` : ""}<button type="button" class="cfav${me.favScope === "here" ? " here" : ""}" data-dish-fav="${id}" aria-pressed="${me.fav}" aria-label="${esc(favLabel)}" title="${esc(favLabel)}">${HEART}</button></div>
    <div class="dbody">
      <div class="dname"><button type="button" class="dopen">${esc(d.name)}</button></div>
      <span class="ddesc">${esc(d.desc || "")}</span>
      ${tagsHtml(d) || `<span class="ftags"></span>`}
      <span class="dwhere">${where}</span>
      <span class="dfoot">${starsMark(me, `<span class="drate none">☆ Rate</span>`)}<b class="dprice">${fmt(price(d, ctx.group))}${d.per ? `<small>/${d.per}</small>` : ""}</b></span>
    </div>
  </article>`;
}

function row(d, data, ctx, withDay) {
  const m = data.mensas[d.m], me = mineFor(d, data);
  const sub = [withDay ? dayName(d.date) : "", m.name, d.meal === "dinner" ? "dinner" : ""].filter(Boolean).join(" · ");
  return `<li><button type="button" class="drow" data-dish="${esc(d.m)}|${esc(d.date)}|${esc(d.line)}|${esc(d.meal)}">
    ${photo(d, "rimg")}
    <span class="rtext"><b>${heartMark(me)}${esc(d.name)}</b><small>${esc(sub)}${tagsHtml(d, "ftags inl")}</small></span>
    <span class="rside"><b>${fmt(price(d, ctx.group))}${d.per ? `<small>/${d.per}</small>` : ""}</b>${starsMark(me)}</span>
  </button></li>`;
}

// The whole tab. ui: {view: "today"|"week"|"mine", sort, favOnly, meal (null|"lunch"|"dinner"|"both"), wday};
// ctx: {group, pos, home, uni, campuses, vegi, vegan, hide, q, history, trucks}
export function view(data, ui, ctx) {
  const seg = `<div class="mseg" role="group" aria-label="Menus">${[["today", "Today"], ["week", "This week"], ["mine", "My dishes"]].map(([v, l]) =>
    `<button type="button" data-mview="${v}" aria-pressed="${ui.view === v}">${l}</button>`).join("")}</div>`;
  if (!data) return seg + `<p class="empty">Loading menus…</p>`;
  if (!data.dishes?.length && !ctx.trucks?.visits?.length) return seg + `<p class="empty">No menus yet. They update a few times a day.</p>`;
  const uzhNote = "";
  const all = filtered(data, ui, ctx);
  const group = GROUPS[ctx.group].toLowerCase();

  const sortNote = SORT_DESC[ui.sort] || SORT_DESC.price;

  if (ui.view === "today") {
    const day = ui.day && data.dishes.some((d) => d.date === ui.day) ? ui.day : showDay(data), meals = mealsFor("today", data, day, ui.meal);
    const list = sortDishes(all.filter((d) => d.date === day && meals.includes(d.meal)), data, ui, ctx);
    const today = day === iso(new Date());
    const mealL = meals.length > 1 ? "Lunch & dinner" : meals[0] === "dinner" ? "Dinner" : "Lunch";
    const head = `<p class="mhead">${today ? `${mealL} today` : `${mealL} on ${dateLabel(day)}`} · ${list.length} dish${list.length === 1 ? "" : "es"} · CHF for ${group}s · ${sortNote}</p>`;
    const trucks = meals.includes("lunch") ? trucksToday(ctx.trucks, ui, ctx, day) : "";
    return seg + uzhNote + (ctx.one ? oneHead(data, ctx) : trucks) + head + (list.length
      ? `<div class="dishes">${list.map((d) => card(d, data, ctx)).join("")}</div>`
      : `<p class="empty">${ui.favOnly ? "None of your ♥ dishes is on today." : "Nothing matches. Try removing a filter."}</p>`);
  }

  if (ui.view === "week") {
    // the week Today shows (at the weekend: the next one), from today on
    const { week, dishes, visits } = weekOf(data, ui, ctx, all), meals = mealsFor("week", data, null, ui.meal);
    const pick = week.includes(ui.wday) ? ui.wday : "all";
    const chips = weekChips(week, pick);
    const list = sortDishes(dishes.filter((d) => (pick === "all" ? week.includes(d.date) : d.date === pick)), data, ui, ctx);
    const mealL = meals.length > 1 ? "" : meals[0] === "dinner" ? " · dinner only" : " · lunch only";
    return seg + uzhNote + chips + (visits.length ? trucksWeek(ctx.trucks, ui, ctx, pick === "all" ? week : [pick]) : "")
      + `<p class="mhead">${list.length} dishes${mealL} · CHF for ${group}s · ${sortNote}</p>`
      + (list.length ? `<ul class="drows">${list.map((d) => row(d, data, ctx, pick === "all")).join("")}</ul>` : `<p class="empty">Nothing matches. Try removing a filter.</p>`);
  }

  // My dishes: everything you rated or ♥ (at every mensa, or at one), with when it's next on (this or next week) or
  // when you last saw it. The filters hide a dish whose next time is filtered out; one not on these two weeks stays.
  const entries = [
    ...Object.entries(mine()).map(([k, v]) => ({ k, v, at: null })),
    ...Object.entries(mineAt()).map(([k, v]) => ({ k: k.slice(0, k.lastIndexOf("@")), v, at: v.at })),
  ].sort((a, b) => (!!b.v.fav - !!a.v.fav) || (b.v.r || 0) - (a.v.r || 0));
  if (!entries.length) return seg + `<p class="empty">Tap ♥ on a dish or rate it in its window, and it shows up here with when it’s on next.</p>`;
  const now = iso(new Date()), meals = mealsFor("mine", data, null, ui.meal);
  const upcoming = (data.dishes || []).filter((d) => d.date >= now);
  const ok = new Set(all.filter((d) => meals.includes(d.meal)));
  const items = entries.flatMap(({ k, v, at }) => {
    const mine = upcoming.filter((d) => sameDish(d.key, k) && (!at || data.mensas[d.m]?.name === at));
    const next = mine.find((d) => ok.has(d));
    if (mine.length && !next) return []; // on again, but not with these filters
    if (!mine.length && hideWords(ctx.hide?.words).some((w) => (v.name || k).toLowerCase().includes(w))) return [];
    const past = Array.isArray(ctx.history?.[k]) ? ctx.history[k].filter((e) => !at || data.mensas[e[1]]?.name === at).slice(-1)[0] : null;
    const when = next ? `On ${whenLabel(next.date)} at ${esc(data.mensas[next.m]?.name || "")}` : past ? `Last on ${dateLabel(past[0])}` : "Not on the menu these two weeks";
    const scope = at ? `<span class="scopelbl here">only at ${esc(at)}</span>` : `<span class="scopelbl">every mensa</span>`;
    const me = { at, fav: !!v.fav, favScope: v.fav ? (at ? "here" : "all") : null, r: v.r || 0, rScope: v.r ? (at ? "here" : "all") : null };
    return [`<li><button type="button" class="drow"${next ? ` data-dish="${esc(next.m)}|${esc(next.date)}|${esc(next.line)}|${esc(next.meal)}"` : " disabled"}>
      ${next ? photo(next, "rimg") : noPhoto("rimg")}
      <span class="rtext"><b>${heartMark(me)}${esc(v.name || k)}</b><small class="${next ? "soon" : ""}">${when}</small><small>${scope}</small></span>
      <span class="rside">${starsMark(me)}</span>
    </button></li>`];
  });
  return seg + (items.length ? `<ul class="drows">${items.join("")}</ul>` : `<p class="empty">Nothing matches. Try removing a filter.</p>`);
}

// This week's days (at the weekend: the next week's), from today on, with the dishes and truck visits of the meals shown
export function weekOf(data, ui, ctx, all = filtered(data, ui, ctx)) {
  const mon = mondayOf(showDay(data)), now = iso(new Date()), meals = mealsFor("week", data, null, ui.meal);
  const dishes = all.filter((d) => meals.includes(d.meal)), visits = meals.includes("lunch") ? truckVisits(ctx.trucks, ui, ctx) : [];
  const week = [...new Set([...dishes.map((d) => d.date), ...visits.map((v) => v.date)])].sort().filter((d) => mondayOf(d) === mon && d >= now);
  return { week, dishes, visits };
}
// the day chips (All, Mon, Tue, …): above the list on phones, in the filter row on wider screens (app.js, style.css)
export const weekChips = (week, pick, cls = "") => `<div class="mdays${cls ? ` ${cls}` : ""}" role="group" aria-label="Day">${[["all", "All"], ...week.map((d) => [d, dayName(d)])].map(([v, l]) =>
  `<button type="button" class="chip" data-mday="${v}" aria-pressed="${pick === v}">${l}</button>`).join("")}</div>`;

// One mensa (from the map, ./#mensa=<name>): its hours, how full it is now and the quietest time today, then its dishes
function oneHead(data, ctx) {
  const ms = Object.values(data.mensas).filter((m) => m.name === ctx.one);
  if (!ms.length) return "";
  const m = ms[0], o = ctx.occ?.[m.name];
  const hrs = ms.map((x) => [x.meal, hoursToday(x)]), hours = hrs.some(([, h]) => h)
    ? hrs.filter(([, h]) => h).map(([meal, h]) => `${meal === "dinner" ? "dinner" : "lunch"} ${esc(h)}`).join(" · ") : "closed today";
  const occ = o ? `<p class="monow">${o.pct != null ? `Now ${occHtml(o)}` : "No live count right now"}${o.best ? ` · <span>quietest today around <b>${esc(o.best)}</b> (usually ${o.bestPct}%)</span>` : ""}</p>`
    : `<p class="sub">No occupancy data for this mensa.</p>`;
  return `<section class="monehead"><div class="mone1"><div><h2>${esc(m.name)}</h2>
      <p class="sub">${esc([m.uni?.toUpperCase(), m.campus, m.building].filter(Boolean).join(" · "))} · ${hours}</p></div>
      <div class="mone2">${m.building && BUILDINGS[m.building] ? `<a class="chip" href="map.html#mensa@${esc(encodeURIComponent(m.building))}">Map</a>` : ""}
      <button type="button" class="chip" data-mone="">✕ All mensas</button></div></div>${occ}</section>`;
}

// One dish's window: photo, prices, your rating and ♥, the names it came under, how often it comes back.
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "the web"; } };
// FOOD2050's climate rating (UZH): its three colours, low / medium / high warming
const climateTag = (d) => d.climate ? `<span class="ctag ${esc(d.climate)}" title="Climate impact (FOOD2050)">climate: ${esc(d.climate)}</span>` : "";
const NUTRI = [["kcal", "Energy", "kcal"], ["protein", "Protein", "g"], ["carbs", "Carbohydrates", "g"], ["sugar", "of which sugar", "g"],
  ["fat", "Fat", "g"], ["fibre", "Fibre", "g"], ["salt", "Salt", "g"]];
// Ingredients, allergens (and traces) and nutrition per portion, where the mensa gives them
function factsHtml(d) {
  const parts = [];
  if (d.ingr) parts.push(`<section><h3>Ingredients</h3><p>${esc(d.ingr)}</p></section>`);
  if (d.allerg?.length || d.trace?.length) {
    parts.push(`<section><h3>Allergens</h3>${d.allerg?.length ? `<p class="allerg">${d.allerg.map((a) => `<span>${esc(a)}</span>`).join("")}</p>` : `<p class="sub">None declared.</p>`}
      ${d.trace?.length ? `<p class="sub">May contain traces of ${d.trace.map(esc).join(", ")}.</p>` : ""}
      <p class="sub">Ask at the counter if it matters: recipes can change on the day.</p></section>`);
  }
  if (d.orig) parts.push(`<section><h3>Origin</h3><p>${esc(d.orig)}</p></section>`);
  const n = d.nutri;
  if (n?.kcal) {
    parts.push(`<section><h3>Nutrition <small>per portion${n.g ? `, ${n.g} g` : ""}</small></h3><table class="nutri">${NUTRI.filter(([k]) => n[k] != null)
      .map(([k, label, unit]) => `<tr><th scope="row">${label}</th><td>${k === "kcal" ? Math.round(n[k]) : n[k].toFixed(1)} ${unit}</td></tr>`).join("")}</table></section>`);
  }
  return parts.join("");
}

export function dishHtml(d, data, ctx) {
  const m = data.mensas[d.m], [k] = myEntry(d.key), me = mineFor(d, data);
  const hist = Object.entries(ctx.history || {}).filter(([hk, v]) => hk !== "_v" && Array.isArray(v) && sameDish(hk, d.key));
  const seen = hist.flatMap(([, v]) => v).sort((a, b) => a[0].localeCompare(b[0]));
  const names = [...new Set([d.name, ...seen.map((e) => e[2])])];
  const others = hist.filter(([hk]) => hk !== d.key && hk !== k);
  const now = iso(new Date());
  const next = (data.dishes || []).filter((x) => x.date > d.date && x.date >= now && sameDish(x.key, d.key))[0];
  const times = new Set(seen.map((e) => e[0])).size;
  return `<div class="dhero">${photo(d, "himg")}</div>
    <div class="dhead">
      <div><h2 id="dishTitle">${esc(d.name)}</h2>
        <p class="sub">${mensaLink(m)}${d.line ? ` · ${esc(lineName(d.line))}` : ""} · ${dateLabel(d.date)}, ${d.meal === "dinner" ? "dinner" : "lunch"} ${esc(hoursOn(m, d.date) || m.hours)}${ctx.occ?.[m.name]?.pct != null ? ` · ${occHtml(ctx.occ[m.name])}` : ""}</p></div>
      <button type="button" class="dfav${me.favScope === "here" ? " here" : ""}" data-dfav aria-pressed="${me.fav}" aria-label="Favourite dish">${me.fav ? "♥" : "♡"}</button>
    </div>
    ${d.desc ? `<p class="ddesc2">${esc(d.desc)}</p>` : ""}
    <p class="dprices">${GROUPS.map((g, i) => d.p?.[i] != null ? `<span${i === ctx.group ? ' class="mine"' : ""}>${g} <b>${fmt(d.p[i])}</b>${d.per ? ` /${d.per}` : ""}</span>` : "").join("")}${dietTags(d).map((k) => `<span class="ftag t-${k}">${TAG_LABEL[k]}</span>`).join("")}${climateTag(d)}${d.bal ? `<span class="btag">balanced</span>` : ""}</p>
    ${factsHtml(d)}
    <section><h3>Your rating</h3>
      <div class="dstars${me.rScope === "here" ? " here" : ""}" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map((n) =>
        `<button type="button" data-drate="${n}" aria-label="${n} star${n > 1 ? "s" : ""}" aria-pressed="${me.r === n}">${n <= me.r ? "★" : "☆"}</button>`).join("")}</div>
      <p class="sub">${me.r ? ["", "Didn’t like it", "Meh", "Fine", "Good", "Love it"][me.r] + (me.from ? ` · from “${esc(me.from)}”` : "") : "Tap a star, then choose: only at this mensa, or at every mensa."}</p>
      ${me.fav || me.r ? `<p class="scopes">${me.fav ? `<span class="scopelbl${me.favScope === "here" ? " here" : ""}">♥ ${me.favScope === "here" ? `only at ${esc(m.name)}` : "at every mensa"}</span>` : ""}${me.r ? `<span class="scopelbl${me.rScope === "here" ? " here" : ""}">★ ${me.rScope === "here" ? `only at ${esc(m.name)}` : "at every mensa"}</span>` : ""}</p>` : ""}</section>
    <section><h3>When it’s on</h3>
      <p>${next ? `<b class="soon">Next: ${whenLabel(next.date)}</b> at ${esc(data.mensas[next.m]?.name || "")}` : "Not again in this or next week’s menus."}</p>
      ${times > 1 ? `<p class="sub">Served ${times} times, first on ${dateLabel(seen[0][0])}</p>` : `<p class="sub">First time on the menu since menus are kept (December 2026).</p>`}</section>
    ${names.length > 1 || others.length ? `<section><h3>Counted as the same dish</h3><ul class="snames">${names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
      ${others.map(([hk, v]) => `<p class="sub">“${esc(v.slice(-1)[0][2])}” <button type="button" class="linkbtn" data-split="${esc(hk)}">Not the same</button></p>`).join("")}</section>` : ""}
    <p><a href="${esc(m.link)}" target="_blank" rel="noopener">${esc(m.name)} on ${esc(hostOf(m.link))}</a></p>`;
}

// The popup after tapping ♥ or a star: for this dish only at this mensa, or at every mensa (also under similar names)
export function scopeHtml(d, data, field, value) {
  const me = mineFor(d, data), cur = field === "fav" ? me.favScope : me.rScope, set = field === "fav" ? me.fav : me.r;
  const what = field === "fav" ? "♥" : stars(value);
  const on = (sc) => cur === sc && (field === "fav" || me.r === value);
  const icon = field === "fav" ? HEART : "★";
  return `<p class="scopekick">${field === "fav" ? (me.fav ? "Your ♥" : "♥ this dish") : `Rate it <span class="drate">${what}</span>`}</p>
    <h2 id="scopeTitle">${esc(d.name)}</h2>
    <div class="scopebtns">
      <button type="button" class="scopebtn here" data-scope="here" aria-pressed="${on("here")}">
        <span class="scopeic">${icon}</span><span><b>Only at ${esc(me.at)}</b><small>This dish here, nowhere else</small></span></button>
      <button type="button" class="scopebtn all" data-scope="all" aria-pressed="${on("all")}">
        <span class="scopeic">${icon}</span><span><b>At every mensa</b><small>Wherever it’s on, also under a similar name</small></span></button>
    </div>
    ${set ? `<p class="scopefoot"><button type="button" class="rmbtn" data-scope="remove">${field === "fav" ? "Remove ♥" : "Remove rating"}</button></p>` : ""}`;
}

export const findDish = (data, id) => {
  const [m, date, line, meal] = id.split("|");
  return data?.dishes?.find((d) => d.m === m && d.date === date && d.line === line && d.meal === meal);
};

// ---- for the map (map.js): each mensa's ♥ dishes on the day the Mensa tab shows
export function favsAt(data, name, date = null) {
  const day = date || showDay(data);
  return (data?.dishes || []).filter((d) => d.date === day && data.mensas[d.m]?.name === name && mineFor(d, data).fav);
}
// A mensa's hours on a date: data/menus.json "days" (official, per day; a date that isn't there: closed), else its usual hours
export const hoursOn = (m, date) => (m?.days ? m.days[date] ?? null : m?.hours ?? null);
export const hoursToday = (m, now = new Date()) => hoursOn(m, iso(now));
export const mensaOpen = (hours, now = new Date()) => {
  const m = String(hours || "").match(/(\d{1,2}):(\d{2})\D+(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const n = now.getHours() * 60 + now.getMinutes();
  return n >= +m[1] * 60 + +m[2] && n < +m[3] * 60 + +m[4];
};
// A mensa's dishes on the day the Mensa tab shows (the map's popup), lunch before dinner
export function dishesAt(data, name, date = null) {
  const day = date || showDay(data);
  return (data?.dishes || []).filter((d) => d.date === day && data.mensas[d.m]?.name === name)
    .sort((a, b) => (a.meal === "dinner") - (b.meal === "dinner"));
}
export const dishId = (d) => `${d.m}|${d.date}|${d.line}|${d.meal}`;
// a small card for the map: photo, name, price; it opens the dish's window in the list (./#dish=<id>)
export function miniCard(d, data, group) {
  const me = mineFor(d, data);
  return `<a class="mcard${me.fav ? " isfav" : ""}${me.favScope === "here" ? " here" : ""}" href="./#dish=${esc(encodeURIComponent(dishId(d)))}" title="${esc(d.name)}">
    ${photo(d, "mcimg")}<span class="mcname">${esc(d.name)}</span>
    <span class="mcfoot">${d.meal === "dinner" ? "<small>dinner</small>" : ""}<b>${fmt(price(d, group))}</b></span></a>`;
}
