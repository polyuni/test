// The Trends tab: how full each library or lounge usually is per weekday and hour, separately for lecture weeks
// ("Semester") and study/exam weeks ("Lernphase"), from data/trends.json (scripts/trends.py). Weekends, holidays and
// the days between periods are left out there. app.js passes in the places (already narrowed by the uni switch,
// campus chips, search and favourites) and the tab's own settings (ui), and handles the clicks.
import { esc, occupancyLevel, openingStatus, buildingLabel, campusLabel } from "./logic.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const H0 = 7, H1 = 21; // the hours trends.json covers
const FULL = 80;       // from here on a place counts as full (occupancyLevel's "high")

export const period = (meta, ui) => ui.period || meta?.current || "semester";
const label = (p) => p === "lernphase" ? "Lernphase" : "Semester";

// Open (and not a Mensa at meal time) on weekday wd at hour h, by the posted hours; UZH libraries have none: open.
const openCache = new Map();
function openAt(s, wd, h) {
  if (!s.hours?.length) return true;
  const k = `${s.title}|${wd}|${h}`;
  if (!openCache.has(k)) {
    const d = new Date(), today = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() + ((wd - today + 7) % 7)); d.setHours(h, 15, 0, 0);
    const o = openingStatus(s.hours, s.has24h, d);
    openCache.set(k, o.open !== false && !o.mealNow);
  }
  return openCache.get(k);
}

// How full s usually is in period p, weekday wd (0 = Mon), at hour h; null without data or while it's closed
export const usual = (s, p, wd, h) => { const v = s.tr?.[p]?.v?.[wd]?.[h - H0]; return v == null || !openAt(s, wd, h) ? null : v; };

// ETH spaces have a code as title and the name as description; UZH libraries have the name as title.
const nameOf = (s) => s.uni === "eth" && s.description ? s.description : s.title;
// the building on the map, its popup open (map.html#spaces@HG)
const mapHref = (s) => `map.html#spaces@${encodeURIComponent(s.building)}`;
const subOf = (s) => [s.uni === "eth" && s.description ? s.title : "", s.campus, s.seats ? `${s.seats} seats` : ""].filter(Boolean).join(" · ");

// A time you can change: a clock, the time and a thin arrow; the real (invisible) <select> lies on top, so the
// phone shows its own picker. data-tp says which setting it changes.
const CLOCK = '<svg class="ck" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const CHEV = '<svg class="cv" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
export function tpick(key, v, what, from = H0, to = H1) {
  const opts = [];
  for (let h = from; h <= to; h++) opts.push([h, `${h}:00`]);
  return tsel(key, v, opts, what, CLOCK);
}
// the same, for any list of [value, label] (e.g. how long you stay)
function tsel(key, v, opts, what, icon = "") {
  const cur = opts.find(([x]) => x === v)?.[1] ?? v;
  return `<label class="tpick">${icon}<span>${cur}</span>${CHEV}<select data-tp="${key}" aria-label="${esc(what)}">${opts.map(([x, l]) =>
    `<option value="${x}"${x === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
}

const pctBadge = (v) => v == null ? `<span class="trpct unknown">–</span>` : `<span class="trpct ${occupancyLevel(v)}">${v}%</span>`;
const fmtDate = (iso) => new Date(`${iso}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// The next period of kind p that hasn't ended yet, for "starts on …"
const nextOf = (meta, p) => (meta?.periods || []).find((x) => x.kind === p && new Date(`${x.to}T23:59`) >= new Date());

export function updatedText(meta, ui) {
  if (!meta) return "Trends";
  const p = period(meta, ui), n = meta.days?.[p] || 0;
  return `Usual occupancy · ${label(p)} · ${n} day${n === 1 ? "" : "s"} of data`;
}

// The period (Semester / Lernphase) as a small dropdown at the start of the line under the main switch
function head(meta, p) {
  const opts = ["semester", "lernphase"].map((k) =>
    `<option value="${k}"${k === p ? " selected" : ""}>${label(k)}${meta?.current === k ? " (now)" : ""}</option>`).join("");
  const pick = `<label class="tpick period"><span>${label(p)}${meta?.current === p ? ' <small class="now">now</small>' : ""}</span>${CHEV}<select data-trsel="period" aria-label="Period">${opts}</select></label>`;
  const n = meta?.days?.[p] || 0;
  const what = p === "lernphase" ? "Lernphase" : "lecture";
  const basis = n ? ` · <span title="Weekdays only; holidays, breaks and the days between periods are left out">${n} ${what} day${n === 1 ? "" : "s"} of data${n < 10 ? ", still few" : ""}</span>` : "";
  return `<p class="sub trhead">${pick}${basis}</p>`;
}

function empty(meta, p) {
  const nx = nextOf(meta, p);
  const when = nx ? (new Date(`${nx.from}T00:00`) > new Date() ? ` The next one starts on ${fmtDate(nx.from)}` : " It has started") : "";
  return `<div class="trcard"><p class="sub">No ${label(p)} days recorded yet.${when}${when ? ", and its numbers show up here from its first weekday." : ""}
    The site saves how full every place is every 10 minutes, so this fills up by itself.</p></div>`;
}

// Mon–Fri: the place that is usually emptiest at the chosen hour
// Mon–Fri: where you'll most likely find a seat if you arrive at ui.best and stay ui.stay hours: the place whose
// fullest hour in that time is the emptiest, with the seats usually left; the best day of the week is marked.
function bestPerDay(places, p, ui) {
  const today = (new Date().getDay() + 6) % 7, stay = ui.stay || 2;
  const hours = Array.from({ length: stay }, (_, i) => ui.best + i).filter((h) => h <= H1);
  const picks = DAYS.map((d, wd) => {
    let best = null;
    for (const s of places) {
      const xs = hours.map((h) => usual(s, p, wd, h));
      if (xs[0] == null || xs.filter((v) => v != null).length * 2 < xs.length) continue; // open when you arrive, and most of the stay
      const peak = Math.max(...xs.filter((v) => v != null));
      // ties: the bigger place (more seats left)
      if (!best || peak < best.peak || (peak === best.peak && (s.seats || 0) > (best.s.seats || 0))) best = { s, peak };
    }
    return best;
  });
  const free = (b) => b.s.seats ? Math.round(b.s.seats * (1 - b.peak / 100)) : null;
  const bestDay = picks.reduce((bi, b, i) => (b && (bi < 0 || b.peak < picks[bi].peak) ? i : bi), -1);
  const rows = picks.map((b, wd) => `<li class="${[wd === today ? "today" : "", wd === bestDay ? "top" : ""].join(" ").trim()}"><span class="d">${DAYS[wd]}</span>
      <span class="n">${b ? `<a href="${mapHref(b.s)}" title="Show on the map">${esc(nameOf(b.s))}</a>${b.s.campus ? `<small>${esc(b.s.campus)}${free(b) != null ? ` · ~${free(b)} seats free` : ""}</small>` : ""}`
        : '<span class="muted">nothing open with data</span>'}</span>
      ${wd === bestDay ? '<span class="tag">best day</span>' : ""}${b ? pctBadge(b.peak) : ""}</li>`).join("");
  const stays = [1, 2, 3, 4, 6].map((n) => [n, `${n} h`]);
  return `<section class="trcard"><div class="trtitle"><h2>Best place if you arrive at</h2>
      <span class="at">${tpick("best", ui.best, "Arrival time", H0, H1 - 1)} for ${tsel("stay", stay, stays, "How long you stay")}</span></div>
    <p class="sub">Each day, the place that usually stays emptiest while you're there (its fullest hour).</p>
    <ul class="trbest">${rows}</ul></section>`;
}

// ---- Best building to study: study places and empty classrooms together. For each hour 7–18:
//   study seats left = Σ seats × (1 − usual %) of the building's libraries and lounges (the Trends numbers), and
//   free classrooms = rooms not booked in that hour (rooms.json, the bookings of the next 7 days),
// as one number, "places": a free classroom counts as up to ROOM_SEATS seats for the part of the hour it is free.
// So a room that stays free most of the day adds the most. roomFree(r): [Mon..Fri][7..18] = free share 0–1, or null.
const ROOM_SEATS = 40, BH = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
function buildings(places, rooms, roomFree, p, ui) {
  if (!roomFree) rooms = [];
  if (!places.length && !rooms.length) return "";
  const day = ui.bday ?? "week"; // 0–4 or "week"
  const wds = day === "week" ? [0, 1, 2, 3, 4] : [day];
  const by = new Map();
  const of = (b, campus) => by.get(b) ?? by.set(b, { b, campus, spaces: [], rooms: [] }).get(b);
  for (const s of places) if (s.building && s.tr?.[p]) of(s.building, s.campus).spaces.push(s);
  for (const r of rooms) if (r.building && roomFree(r)) of(r.building, r.campus).rooms.push(r);
  const rated = [...by.values()].map((x) => {
    const hourly = BH.map((h, hi) => {
      let seats = 0, freeRooms = 0, roomSeats = 0;
      for (const wd of wds) {
        for (const s of x.spaces) { const v = usual(s, p, wd, h); if (v != null && s.seats) seats += s.seats * (1 - v / 100); }
        for (const r of x.rooms) { const f = roomFree(r)[wd]?.[hi] ?? 0; freeRooms += f; roomSeats += f * Math.min(r.seats || ROOM_SEATS, ROOM_SEATS); }
      }
      const n = wds.length;
      return { seats: seats / n, rooms: freeRooms / n, total: (seats + roomSeats) / n };
    });
    const avg = (k) => hourly.reduce((a, o) => a + o[k], 0) / hourly.length;
    const allDay = x.rooms.filter((r) => wds.every((wd) => (roomFree(r)[wd] || []).reduce((a, f) => a + f, 0) / BH.length >= 0.9)).length;
    return { ...x, hourly, score: avg("total"), seats: avg("seats"), freeRooms: avg("rooms"), allDay };
  }).filter((x) => x.score >= 1).sort((a, b) => b.score - a.score).slice(0, 8);
  const chips = [["week", "Week"], ...DAYS.map((d, i) => [i, d])].map(([v, l]) =>
    `<button type="button" class="chip" data-trbday="${v}" aria-pressed="${v === day}">${l}</button>`).join("");
  if (!rated.length) return `<section class="trcard"><div class="trtitle"><h2>Best building to study</h2></div><div class="trdays wide">${chips}</div>
    <p class="sub">No data for these campuses yet.</p></section>`;
  const max = Math.max(...rated.flatMap((x) => x.hourly.map((o) => o.total)), 1);
  const rows = rated.map((x, i) => {
    const open = ui.bopen === x.b;
    const bars = x.hourly.map((o, hi) => `<i style="height:${Math.max(3, (o.total / max) * 100)}%" title="${BH[hi]}:00: ~${Math.round(o.seats)} study seats left, ${Math.round(o.rooms)} free classrooms"></i>`).join("");
    const parts = [x.spaces.length ? `~${Math.round(x.seats)} study seats left` : "", x.rooms.length ? `about ${Math.round(x.freeRooms)} of ${x.rooms.length} classrooms free${x.allDay ? `, ${x.allDay} all day` : ""}` : ""].filter(Boolean);
    return `<li><button type="button" class="bhead expand" data-trbopen="${esc(x.b)}" aria-expanded="${open}">
        <span class="rank">${i + 1}</span><span class="n">${buildingLabel(esc(x.b))}<small>${esc(x.campus || "")}</small></span><b>~${Math.round(x.score)}</b></button>
      <p class="sub">${parts.join(" · ")}</p>
      ${open ? `<div class="bdetail"><div class="trbars tall" role="img" aria-label="Places to sit in ${esc(x.b)} by hour, 7:00 to 18:00">${bars}</div>
        <div class="ticks"><span>7:00</span><span>10:00</span><span>13:00</span><span>16:00</span><span>18:00</span></div>
        <p class="sub">${x.spaces.map((s) => esc(nameOf(s))).slice(0, 4).join(", ")}${x.spaces.length > 4 ? "…" : ""}${x.spaces.length && x.rooms.length ? " · " : ""}${x.rooms.length ? `${x.rooms.length} classroom${x.rooms.length === 1 ? "" : "s"}` : ""}
          · <a href="map.html#spaces@${encodeURIComponent(x.b)}">Map</a></p></div>` : ""}</li>`;
  }).join("");
  return `<section class="trcard"><div class="trtitle"><h2>Best building to study</h2><span class="at">7:00–18:00</span></div>
    <div class="trdays wide" role="group" aria-label="Day">${chips}</div>
    <p class="sub">${places.length && rooms.length ? `Places to sit on average: study seats usually left plus free classrooms (one counts as up to ${ROOM_SEATS} seats while it's free, so rooms free most of the day count most). Classrooms from the bookings of the coming 7 days.`
      : places.length ? "Study seats usually left in each building's libraries and lounges, on average."
      : `Free classrooms on average (each counts as up to ${ROOM_SEATS} seats while it's free, so rooms free most of the day count most), from the bookings of the coming 7 days.`}</p>
    <ol class="trbuild">${rows}</ol></section>`;
}

// One day from ui.from to ui.until: the place that stays emptiest, three more, and one to skip
function planDay(places, p, ui) {
  const from = ui.from, until = Math.max(ui.until, from + 1), wd = ui.day;
  const chips = DAYS.map((d, i) => `<button type="button" class="chip" data-trday="${i}" aria-pressed="${i === wd}">${d}</button>`).join("");
  const hours = Array.from({ length: until - from }, (_, i) => from + i);
  const rated = places.map((s) => {
    const xs = hours.map((h) => usual(s, p, wd, h));
    const known = xs.filter((v) => v != null);
    return { s, xs, peak: known.length ? Math.max(...known) : null, enough: known.length * 2 >= xs.length };
  }).filter((r) => r.enough && r.peak != null).sort((a, b) => a.peak - b.peak);
  const bars = (xs) => `<div class="trbars" aria-hidden="true">${xs.map((v) =>
    `<i class="${v == null ? "unknown" : occupancyLevel(v)}" style="height:${Math.max(v ?? 0, 4)}%"></i>`).join("")}</div>`;
  const pickers = `<div class="trwin">${tpick("from", from, "From", H0, H1 - 1)}<span class="muted">–</span>${tpick("until", until, "Until", H0 + 1, H1)}</div>`;
  let body;
  if (!rated.length) body = `<p class="sub">No data for ${LONG[wd]}s at these times yet.</p>`;
  else {
    const top = rated[0], more = rated.slice(1, 4), worst = rated[rated.length - 1];
    const note = top.peak < 50 ? "stays quiet" : top.peak < FULL ? "busy, but seats left" : "may fill up";
    const fullAt = worst.xs.findIndex((v) => v != null && v >= FULL);
    const skip = rated.length > 1 && fullAt >= 0
      ? `<p class="trskip"><i class="high"></i><span><b>Skip:</b> ${esc(nameOf(worst.s))} is usually full from ${from + fullAt}:00 on ${LONG[wd]}s.</span></p>` : "";
    body = `<div class="trtop">
        <div class="trtopline"><span class="n">${esc(nameOf(top.s))}</span><b class="${occupancyLevel(top.peak)}">≤ ${top.peak}%</b></div>
        <p class="sub">${esc(subOf(top.s))} · ${note} · <a href="${mapHref(top.s)}">Map</a></p>
        ${bars(top.xs)}
        <div class="ticks"><span>${from}:00</span><span>${Math.round((from + until) / 2)}:00</span><span>${until}:00</span></div>
      </div>
      ${more.length ? `<p class="trlabel">Also good</p><ul class="trmore">${more.map((r) =>
        `<li><span class="n">${esc(nameOf(r.s))}<small>${esc(subOf(r.s))}</small></span>${bars(r.xs)}${pctBadge(r.peak)}</li>`).join("")}</ul>` : ""}
      ${skip}`;
  }
  return `<section class="trcard"><div class="trtitle"><h2>Plan a day</h2>${pickers}</div>
    <div class="trdays" role="group" aria-label="Weekday">${chips}</div>${body}</section>`;
}

// One place opened in the table: its usual week hour by hour, a few tips, and Lernphase vs semester
function details(s, p, ui) {
  const lv = (v) => v == null ? "unknown" : occupancyLevel(v);
  let grid = `<span></span>`;
  for (let h = H0; h <= H1; h++) grid += `<span class="hh">${h % 2 ? "" : h}</span>`;
  DAYS.forEach((d, wd) => {
    grid += `<span class="dd">${d}</span>`;
    for (let h = H0; h <= H1; h++) {
      const v = usual(s, p, wd, h);
      grid += `<i class="${lv(v)}" title="${LONG[wd]} ${h}:00: ${v == null ? "no data" : `${v}%`}"></i>`;
    }
  });
  // tips from the same numbers
  let quiet = null, fullDays = [], fullFrom = [];
  DAYS.forEach((d, wd) => {
    let first = null;
    for (let h = 9; h <= 18; h++) {
      const v = usual(s, p, wd, h);
      if (v == null) continue;
      if (!quiet || v < quiet.v) quiet = { v, wd, h };
      if (first == null && v >= FULL) first = h;
    }
    if (first != null) { fullDays.push(d); fullFrom.push(first); }
  });
  const tips = [];
  if (quiet) tips.push(`<li><i class="low"></i>Quietest: ${LONG[quiet.wd]} ${quiet.h}:00 (${quiet.v}%)</li>`);
  if (fullDays.length) tips.push(`<li><i class="high"></i>Usually full from ${Math.min(...fullFrom)}:00 on ${fullDays.length === 5 ? "every weekday" : fullDays.join(", ")}</li>`);
  else if (quiet) tips.push(`<li><i class="low"></i>Doesn't usually get full between 9:00 and 18:00</li>`);
  // Lernphase vs semester at ui.cmp
  const cmp = DAYS.map((d, wd) => {
    const l = usual(s, "lernphase", wd, ui.cmp), m = usual(s, "semester", wd, ui.cmp);
    if (l == null && m == null) return "";
    const diff = l != null && m != null ? `${l - m >= 0 ? "+" : ""}${l - m}` : "";
    return `<li><span class="d">${d}</span><span class="pair"><i class="lern" style="width:${l ?? 0}%"></i><i class="sem" style="width:${m ?? 0}%"></i></span>
      <span class="v">${l ?? "–"} / ${m ?? "–"}%${diff ? ` <small>${diff}</small>` : ""}</span></li>`;
  }).join("");
  return `<div class="trdetail">
    <p class="sub">${esc(subOf(s))} · ${label(p)}, usual week · <a href="${mapHref(s)}">Map</a>
      · <button type="button" class="linkbtn" data-cmp="${esc(s.title)}">${ui.cmp?.has(s.title) ? "✓ In compare" : "⇄ Compare"}</button>
      · <button type="button" class="linkbtn" data-hide="space:${esc(s.title)}">Hide</button></p>
    <div class="trweek" role="img" aria-label="How full ${esc(nameOf(s))} usually is, Monday to Friday, ${H0}:00 to ${H1}:00">${grid}</div>
    ${tips.length ? `<ul class="trtips">${tips.join("")}</ul>` : ""}
    <div class="trtitle sm"><h3>Lernphase vs semester</h3><span class="at">at ${tpick("cmp", ui.cmp, "Time for the comparison")}</span></div>
    ${cmp ? `<ul class="trcmp">${cmp}</ul><p class="trkey"><i class="lern"></i>Lernphase <i class="sem"></i>Semester</p>`
      : `<p class="sub">No data at ${ui.cmp}:00 yet.</p>`}
  </div>`;
}

// Every place × Mon–Fri at the chosen hour, emptiest first; tap a name for its whole week
function table(places, p, ui) {
  const avg = (s) => { const xs = DAYS.map((_, wd) => usual(s, p, wd, ui.heat)).filter((v) => v != null); return xs.length ? xs.reduce((a, b) => a + b) / xs.length : 999; };
  const rows = places.filter((s) => s.tr?.[p]).sort((a, b) => avg(a) - avg(b));
  const head = `<span></span>${DAYS.map((d) => `<span class="dh">${d}</span>`).join("")}`;
  const body = rows.map((s) => {
    const open = ui.open.has(s.title), id = `tr-${s.title.replace(/\W+/g, "-")}`;
    return `<button type="button" class="trname expand" data-tropen="${esc(s.title)}" aria-expanded="${open}" aria-controls="${id}">${esc(nameOf(s))}</button>`
      + DAYS.map((_, wd) => { const v = usual(s, p, wd, ui.heat); return `<span class="cell ${v == null ? "unknown" : occupancyLevel(v)}">${v == null ? "–" : `${v}%`}</span>`; }).join("")
      + (open ? `<div class="trrow" id="${id}">${details(s, p, ui)}</div>` : "");
  }).join("");
  return `<section class="trcard"><div class="trtitle"><h2>How full</h2><span class="at">at ${tpick("heat", ui.heat, "Time for the table")}</span></div>
    ${rows.length ? `<div class="trgrid">${head}${body}</div>
      <p class="trkey"><i class="low"></i>under 50% <i class="medium"></i>50–80% <i class="high"></i>over 80% <span>tap a name for its week</span></p>`
      : `<p class="sub">No data yet for these places.</p>`}</section>`;
}

// ---- Compare (the window behind the floating "Compare" button): 2–4 places picked with ⇄, their usual day hour by
// hour (one weekday, or the week's average), and Mon–Fri side by side. ui.cday: "week" or 0–4.
// colours of the compared places (style.css --cmp1…--cmp4: one set for light, one for dark mode)
export const CMP_COLORS = [1, 2, 3, 4].map((i) => `var(--cmp${i})`);
export function compareView(chosen, meta, ui) {
  const p = period(meta, ui), day = ui.cday ?? "week", wds = day === "week" ? [0, 1, 2, 3, 4] : [day];
  const at = (s, h) => mean(wds.map((wd) => usual(s, p, wd, h)));
  const hours = []; for (let h = H0; h <= H1; h++) hours.push(h);
  const chips = [["week", "Week"], ...DAYS.map((d, i) => [i, d])].map(([v, l]) =>
    `<button type="button" class="chip" data-trcday="${v}" aria-pressed="${v === day}">${l}</button>`).join("");
  const legend = chosen.map((s, i) => `<li><i style="background:${CMP_COLORS[i]}"></i><span>${esc(nameOf(s))}<small>${esc(subOf(s))}</small></span>
    <button type="button" class="x" data-cmp="${esc(s.title)}" aria-label="Remove ${esc(nameOf(s))}">×</button></li>`).join("");
  const bars = hours.map((h) => `<span title="${h}:00: ${chosen.map((s) => `${esc(nameOf(s))} ${at(s, h) == null ? "–" : `${Math.round(at(s, h))}%`}`).join(", ")}">${chosen.map((s, i) =>
    `<i style="height:${Math.max(at(s, h) ?? 0, 2)}%;background:${CMP_COLORS[i]}"></i>`).join("")}</span>`).join("");
  const avg = (s) => mean(wds.flatMap((wd) => WEEK_HOURS.map((h) => usual(s, p, wd, h))));
  const avgs = chosen.map(avg), known = avgs.filter((v) => v != null);
  const when = day === "week" ? "on weekdays" : `on ${LONG[day]}s`;
  const best = known.length ? chosen[avgs.indexOf(Math.min(...known))] : null;
  const verdict = known.length < 2 ? "Not enough data for these places yet."
    : Math.max(...known) - Math.min(...known) < 5 ? `About the same ${when}, 7:00–18:00.`
    : `<b>${esc(nameOf(best))}</b> is usually the emptiest ${when}: ${Math.round(Math.min(...known))}% (7:00–18:00).`;
  const perDay = day === "week" ? `<table class="cmpdays"><thead><tr><th></th>${DAYS.map((d) => `<th>${d}</th>`).join("")}</tr></thead><tbody>${chosen.map((s, i) => {
    const vals = DAYS.map((_, wd) => mean(WEEK_HOURS.map((h) => usual(s, p, wd, h))));
    return `<tr><th><i style="background:${CMP_COLORS[i]}"></i></th>${vals.map((v, wd) => {
      const col = chosen.map((x) => mean(WEEK_HOURS.map((h) => usual(x, p, wd, h)))).filter((x) => x != null);
      return `<td class="${v != null && col.length > 1 && v === Math.min(...col) ? "win" : ""}">${v == null ? "–" : `${Math.round(v)}%`}</td>`;
    }).join("")}</tr>`; }).join("")}</tbody></table>` : "";
  return `<p class="sub">${label(p)} · usual levels</p><ul class="cmplegend">${legend}</ul>
    <div class="trdays wide" role="group" aria-label="Day">${chips}</div>
    <p class="calmline">${verdict}</p>
    <div class="cmpbars" role="img" aria-label="Usual occupancy by hour">${bars}</div>
    <div class="ticks"><span>${H0}:00</span><span>11:00</span><span>15:00</span><span>${H1}:00</span></div>${perDay}`;
}

// The Trends tab. ui.kind: "all", "libraries" (usual occupancy of libraries and lounges) or "classrooms" (from the
// bookings). extra: rooms and roomFree for the building ranking; roomsCard and topRooms (made by app.js from the
// bookings) show even before there is occupancy data.
export function view(places, meta, ui, { rooms = [], roomFree = null, roomsCard = "", topRooms = "", home = "", minDays } = {}) {
  const kind = ui.kind || "all", libs = kind !== "classrooms", cls = kind !== "libraries";
  const p = period(meta, ui);
  let out = `<div class="seg trseg trkind" role="group" aria-label="Show">${[["all", "All"], ["libraries", "Libraries"], ["classrooms", "Classrooms"]].map(([k, l]) =>
    `<button type="button" data-trkind="${k}" aria-pressed="${k === kind}">${l}</button>`).join("")}</div>`;
  const hasData = !!meta && meta.days?.[p] > 0;
  const withData = hasData ? places.filter((s) => s.tr?.[p]) : [];
  // "This week" on top (the same as the Monday pop-up), once there is enough data of the current period
  const week = libs ? weekly(places, meta, { home, minDays }) : "";
  const weekCard = week ? `<section class="trcard weekcard" aria-label="This week"><div class="trtitle"><h2>This week</h2></div>${week}</section>` : "";
  if (libs) {
    if (!meta) out += `<p class="empty">Couldn't load the trends. Please reload.</p>`;
    else {
      out += head(meta, p) + weekCard;
      if (!hasData) out += empty(meta, p);
      else if (!withData.length) out += `<p class="empty">No places with data match. Try removing a filter.</p>`;
      else out += bestPerDay(withData, p, ui) + calmestDay(withData, p);
    }
  }
  if (cls) out += roomsCard + topRooms;
  out += buildings(libs ? withData : [], cls ? rooms : [], cls ? roomFree : null, p, ui);
  if (libs && withData.length) out += planDay(withData, p, ui) + table(withData, p, ui);
  return out;
}

// ---- How full each weekday usually is, 7:00–18:00 over these places (the "Calmest day" card and "This week")
const WEEK_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b) / v.length : null; };
export function dayLevels(places, p) {
  return DAYS.map((_, wd) => mean(places.flatMap((s) => WEEK_HOURS.map((h) => usual(s, p, wd, h)))));
}
const calmBusy = (levels) => {
  const known = levels.map((v, wd) => [v, wd]).filter(([v]) => v != null).sort((a, b) => a[0] - b[0]);
  return known.length >= 2 ? [known[0], known[known.length - 1]] : null;
};

// Trends tab: Mon–Fri as bars, the calmest one marked
function calmestDay(places, p) {
  const levels = dayLevels(places, p), cb = calmBusy(levels);
  if (!cb) return "";
  const [[lo, lwd], [hi, hwd]] = cb;
  const bars = levels.map((v, wd) => `<li${wd === lwd ? ' class="calm"' : ""}><span class="bar"><i class="${v == null ? "unknown" : occupancyLevel(v)}" style="height:${Math.max(v ?? 0, 3)}%"></i></span>
    <span class="v">${v == null ? "–" : `${Math.round(v)}%`}</span><span class="d">${DAYS[wd]}</span></li>`).join("");
  return `<section class="trcard"><div class="trtitle"><h2>Calmest day</h2><span class="at">7:00–18:00, usual</span></div>
    <p class="calmline"><b class="low">${LONG[lwd]}</b> is usually the calmest (${Math.round(lo)}%), <b class="high">${LONG[hwd]}</b> the busiest (${Math.round(hi)}%).</p>
    <ul class="trdaysbar" role="img" aria-label="How full Monday to Friday usually are">${bars}</ul></section>`;
}

// ---- "This week": the pop-up on the first visit of each week (from Monday): which place to go to this week, the
// busiest one, and the calmest day, 7:00–18:00, for the home campus if one is set. "" without enough data (fewer than
// MIN_DAYS days of the current period, or between periods).
const MIN_DAYS = 5;
export function weekly(places, meta, { home = "", minDays = MIN_DAYS } = {}) {
  const p = meta?.current;
  if (!p || (meta.days?.[p] || 0) < minDays) return "";
  const all = places.filter((s) => s.tr?.[p]);
  const pool = home && all.some((s) => s.campus === home) ? all.filter((s) => s.campus === home) : all;
  const preview = minDays < MIN_DAYS; // ?preview: take what there is
  const rated = pool.map((s) => {
    const days = DAYS.map((_, wd) => mean(WEEK_HOURS.map((h) => usual(s, p, wd, h))));
    const known = days.map((v, wd) => [v, wd]).filter(([v]) => v != null);
    return { s, avg: mean(days), calm: known.reduce((a, c) => (!a || c[0] < a[0] ? c : a), null), enough: known.length >= (preview ? 1 : 3) };
  }).filter((r) => r.enough && r.avg != null).sort((a, b) => a.avg - b.avg);
  if (!rated.length) return "";
  const known2 = (r) => r.calm && rated.length && DAYS.filter((_, wd) => usual(r.s, p, wd, 12) != null).length > 1 ? ` · calmest on ${LONG[r.calm[1]]}s (${Math.round(r.calm[0])}%)` : "";
  const go = rated[0], busy = rated.length > 1 ? rated[rated.length - 1] : null, cb = calmBusy(dayLevels(pool, p));
  const where = pool === all ? "all campuses" : campusLabel(home);
  const soon = (meta.periods || []).find((x) => { const d = (new Date(`${x.from}T00:00`) - new Date()) / 864e5; return d > 0 && d <= 7; });
  return `<p class="sub">${label(p)} · usual levels 7:00–18:00 · ${esc(where)}</p>
    <div class="wk go"><span class="k">Go-to place this week</span>
      <a class="n" href="${mapHref(go.s)}">${esc(nameOf(go.s))}</a>
      <span class="sub">about ${Math.round(go.avg)}% full on average${known2(go)}</span></div>
    ${busy ? `<div class="wk busy"><span class="k">Busiest</span><span class="n">${esc(nameOf(busy.s))}</span>
      <span class="sub">about ${Math.round(busy.avg)}% full on average: go early or pick another place</span></div>` : ""}
    ${cb ? `<div class="wk calm"><span class="k">Calmest day</span><span class="n">${LONG[cb[0][1]]}</span>
      <span class="sub">about ${Math.round(cb[0][0])}% full · busiest: ${LONG[cb[1][1]]} (${Math.round(cb[1][0])}%)</span></div>` : ""}
    ${soon ? `<p class="sub">Note: ${label(soon.kind)} starts on ${new Date(`${soon.from}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}${soon.kind === "lernphase" ? ", and libraries usually get busier" : ""}.</p>` : ""}`;
}
