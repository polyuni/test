// node scripts/test_logic.mjs
import assert from "node:assert/strict";
import { distance, roomStatus, dayTimeline, occupancyLevel, vsUsual, campusOf, campusLabel, campusLabelHtml, HOME_ICON, formatDistance, openingStatus, shortStay, daySchedule, uniOf, roomTitle, placeOrder, withExtra } from "../site/logic.js";
import { sortDishes, view as mensaView, setMine, sameDish, myEntry, mineFor, setFor, scopeHtml, hiddenDish, hideCount, mealsFor, meatOf, dietTags, truckVisits, filtered, priceRange, favsAt, mensaOpen, occHtml, hoursOn, dishesAt, miniCard } from "../site/mensa.js";

// HG -> CAB is ~220 m
const d = distance([47.37642, 8.547995], [47.37837, 8.548801]);
assert.ok(d > 200 && d < 240, `HG-CAB ${d}`);
assert.equal(campusOf("HG"), "Zentrum");
assert.equal(campusOf("HCI"), "Hönggerberg");
assert.deepEqual(["KOL", "Y15", "TFA", "BIN", "AFL", "ZB", "BOT", "nope"].map(campusOf),
  ["Zentrum", "Irchel", "Irchel", "Oerlikon", "Oerlikon", "Zentrum", "Zentrum", "Zentrum"]);
assert.equal(uniOf("HG"), "eth"); assert.equal(uniOf("KOL"), "uzh");
assert.equal(roomTitle({ building: "HG", floor: "E", room: "5" }), "HG E 5");
assert.equal(roomTitle({ uni: "uzh", building: "KOL", floor: "F", room: "101" }), "KOL-F-101");
assert.equal(formatDistance(220), "220 m · 4 min walk");

const at = (h, m = 0) => new Date(2026, 10, 9, h, m); // Monday
const busy = [
  ["2026-11-09T10:15:00", "2026-11-09T12:00:00"],
  ["2026-11-09T12:00:00", "2026-11-09T13:00:00"], // back-to-back
  ["2026-11-09T15:00:00", "2026-11-09T16:00:00"],
];
let s = roomStatus(busy, at(9));
assert.equal(s.free, true); assert.equal(s.until.getHours(), 10); assert.equal(s.until.getMinutes(), 15);
s = roomStatus(busy, at(11));
assert.equal(s.free, false); assert.equal(s.nextFree.getHours(), 13);
s = roomStatus(busy, at(16, 30));
assert.equal(s.free, true); assert.equal(s.until.getHours(), 21);
assert.equal(s.next, null); // nothing booked before 21:00
assert.equal(roomStatus(busy, at(9)).next.getHours(), 10);
assert.equal(roomStatus(busy, at(22)).closed, true);
// Short stays: 10:15 booking seen at 10:05 is 10 min; with a 4-min walk, 6 min after arrival; at 9:00, fine.
assert.equal(shortStay(roomStatus(busy, at(10, 5)), at(10, 5)), 10);
assert.equal(shortStay(roomStatus(busy, at(10, 5)), at(10, 5), 4), 6);
assert.equal(shortStay(roomStatus(busy, at(10, 5)), at(10, 5), 15), -5);
assert.equal(shortStay(roomStatus(busy, at(9)), at(9)), null);
assert.equal(shortStay(roomStatus(busy, at(11)), at(11)), null); // booked now: nothing to warn about
assert.equal(roomStatus([["2026-11-09T00:00:00", "2026-11-09T23:59:00"]], at(12)).nextFree, null);

// Day schedule: gaps and bookings from 07 to 21, back-to-back bookings merged.
const hm = (d) => d.toTimeString().slice(0, 5);
assert.deepEqual(daySchedule(busy, at(9)).map(([a, b, x]) => `${hm(a)}-${hm(b)}${x ? "B" : ""}`),
  ["07:00-10:15", "10:15-13:00B", "13:00-15:00", "15:00-16:00B", "16:00-21:00"]);
assert.deepEqual(daySchedule([], at(9)).length, 1);
assert.equal(daySchedule([...busy, ["2026-11-10T08:00:00", "2026-11-10T09:00:00"]], at(9)).length, 5); // other days ignored
assert.deepEqual(daySchedule([["2026-11-09T06:00:00", "2026-11-09T08:00:00"], ["2026-11-09T07:30:00", "2026-11-09T09:00:00"]], at(9))
  .map(([a, b, x]) => `${hm(a)}-${hm(b)}${x ? "B" : ""}`), ["07:00-09:00B", "09:00-21:00"]);

const tl = dayTimeline(busy, at(9));
assert.equal(tl.length, 3);
assert.ok(Math.abs(tl[0][0] - 3.25 / 14) < 1e-9);

// Inside one building: tracked, then libraries, then small rooms; bigger first
const inHG = [
  { title: "HG J 60.0039", description: "Korridor HG J Nord", pct: null, seats: 10 },
  { title: "HG H 30.0059", description: "ETH-Bibliothek, Atrium Nord", pct: null, seats: 14 },
  { title: "HG E 20.0029", description: "Risalit HG E Nord", pct: null, seats: 30 },
  { title: "HG H 30.1", description: "ETH-Bibliothek, Lesesaal", pct: 80, seats: 100 },
  { title: "UB Law", description: "UZH library", pct: null, seats: 500 },
];
assert.deepEqual([...inHG].sort(placeOrder).map((s) => s.title), ["HG H 30.1", "UB Law", "HG H 30.0059", "HG E 20.0029", "HG J 60.0039"]);

assert.equal(occupancyLevel(null), "unknown");
assert.equal(occupancyLevel(40), "low");
assert.equal(occupancyLevel(90), "high");
// Opening hours. 2026-11-07 is a Saturday.
const lib = ["Sat - Sun: 08.00 - 17.00", "Mon - Fri: 08.00 - 22.00"];
assert.equal(openingStatus(lib, false, new Date(2026, 10, 7, 17, 21)).open, false); // the reported bug
assert.equal(openingStatus(lib, false, new Date(2026, 10, 7, 10)).open, true);
assert.equal(openingStatus(lib, false, new Date(2026, 10, 7, 10)).today, "08:00–17:00");
assert.equal(openingStatus(lib, false, at(21, 59)).open, true);
const cafe = ["Mon - Fri: 07.00 - 20.30", "Sat - Sun: Closed", "Meal time: Mon - Fri: 11.15 - 13.45", "24-hour access via ETH card"];
assert.equal(openingStatus(cafe, true, at(3)).open, true); // 24h card access
assert.equal(openingStatus(cafe, true, at(12)).open, false); // meal time
assert.equal(openingStatus(cafe, true, at(12)).mealNow, true);
assert.equal(openingStatus(cafe, false, new Date(2026, 10, 8, 12)).today, "Closed");
assert.equal(openingStatus(["Sun: 10.00 - 16.00"], false, at(12)).open, null); // no line for Monday
// "Meal times" with lunch and dinner (Mensa Polyterrasse)
const poly = ["Mon - Fri: 06.00 - 21.00", "Sat - Sun: Closed", "Meal times: Mon - Fri: 11.15 - 14.00 and 17.30 - 19.30"];
assert.equal(openingStatus(poly, false, at(12)).open, false);
assert.equal(openingStatus(poly, false, at(12)).mealUntil, "14:00");
assert.equal(openingStatus(poly, false, at(15)).open, true);
assert.equal(openingStatus(poly, false, at(18)).mealUntil, "19:30");
assert.equal(openingStatus(poly, false, at(15)).mealText, "11:15–14:00, 17:30–19:30");
assert.equal(openingStatus(poly, false, at(20)).open, true);
// Map seasons, from the date
const { season } = await import("../site/map-style.js");
const on = (m, d) => season(new Date(2026, m - 1, d));
assert.deepEqual([on(1, 15), on(2, 28), on(3, 1), on(5, 31), on(6, 1), on(9, 21), on(9, 22), on(11, 30), on(12, 1)],
  ["winter", "winter", "spring", "spring", "summer", "summer", "autumn", "autumn", "winter"]);
assert.equal(vsUsual(50, 40), "as busy as usual"); assert.equal(vsUsual(51, 40), "busier than usual");
assert.equal(vsUsual(29, 40), "less busy than usual"); assert.equal(vsUsual(50, null), null); assert.equal(vsUsual(null, 40), null);
// Infozentrum count fills in for ETH's feed (only when that has none, and only while fresh)
{
  const now = Date.parse("2026-12-11T10:00:00Z"), extra = { generated: "2026-12-11T09:55:00Z", places: {
    "HCIG5.1": { pct: 60, occupancy: 92, max: 153, trend: "increasing", closed: false }, CABF31: { pct: 5, occupancy: 1, max: 20, trend: "stable", closed: false } } };
  const live = withExtra(new Map([["HCIG5.1", { status: "unknown" }], ["CABF31", { status: "open", occupancyPercentage: 70 }]]), extra, now);
  assert.equal(live.get("HCIG5.1").occupancyPercentage, 60); assert.equal(live.get("HCIG5.1").maxPeople, 153);
  assert.equal(live.get("CABF31").occupancyPercentage, 70);
  assert.equal(withExtra(new Map(), extra, now + 3600e3).size, 0);
  assert.equal(withExtra(new Map(), null, now).size, 0);
}
// Campus display labels and SVG home icon
assert.deepEqual(["Zentrum", "Hönggerberg", "Irchel", "Oerlikon"].map(campusLabel),
  ["ETH & UZH Zentrum", "ETH Hönggerberg", "UZH Irchel", "ETH & UZH Oerlikon"]);
assert.equal(campusLabelHtml("Zentrum"), `<span class="cl-pre">ETH &#38; UZH </span>Zentrum`); // the prefix hides on phones
assert.ok(HOME_ICON.includes("<svg") && HOME_ICON.includes("home-ico"));

// Mensa sorting (including price_desc) and small-card heart button + rating rendering
{
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const today = new Date();
  const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const data = {
    mensas: {
      a: { name: "Mensa A", uni: "eth", campus: "Zentrum", building: "HG", hours: "11:00–13:30", link: "https://ethz.ch" },
      b: { name: "Mensa B", uni: "eth", campus: "Hönggerberg", building: "HCI", hours: "11:00–13:30", link: "https://ethz.ch" },
    },
    dishes: [
      { m: "a", date: isoToday, meal: "lunch", line: "Garden", key: "curry", name: "Veg Curry", p: [7.5, 11.5, 14.5], veg: 2 },
      { m: "b", date: isoToday, meal: "lunch", line: "Street", key: "burger", name: "Beef Burger", p: [12.5, 15.5, 18.5], veg: 0 },
      { m: "a", date: isoToday, meal: "lunch", line: "Buffet", key: "salad", name: "Salad", p: null, veg: 2 },
    ],
  };
  const ctx = { group: 0, pos: null, home: "Hönggerberg", uni: "both", campuses: [], vegi: false, vegan: false, q: "", history: {}, trucks: null };
  assert.deepEqual(sortDishes(data.dishes, data, { sort: "price" }, ctx).map((d) => d.key), ["curry", "burger", "salad"]);
  assert.deepEqual(sortDishes(data.dishes, data, { sort: "price_desc" }, ctx).map((d) => d.key), ["burger", "curry", "salad"]);
  setMine("burger", "Beef Burger", { r: 5, fav: true });
  assert.deepEqual(sortDishes(data.dishes, data, { sort: "rating" }, ctx).map((d) => d.key), ["burger", "curry", "salad"]);
  const html = mensaView(data, { view: "today", sort: "price_desc", favOnly: false, meal: "lunch", wday: "all", day: isoToday }, ctx);
  assert.ok(html.includes("highest price first"));
  assert.ok(html.includes('data-dish-fav="b|'));
  assert.ok(html.includes('aria-pressed="true"'));
  assert.ok(html.includes("★★★★★"));
  assert.ok(html.includes("☆ Rate"));
  // Same-dish matching excludes dietary tags: "Spinat Spätzli" must not match "Spätzli"
  assert.equal(sameDish("spatzli spinat vegi", "spatzli vegi"), false);
  assert.equal(sameDish("chicken masala tikka", "chicken masala rice tikka"), true);
  assert.equal(sameDish("ramen", "ramen vegi"), false);
  setMine("spatzli spinat vegi", "Spinat Spätzli", { r: 4, fav: true });
  assert.equal(myEntry("spatzli spinat vegi")[1]?.fav, true);
  assert.equal(myEntry("spatzli vegi")[1], null);

  // ♥ and stars only at one mensa, or at every mensa: the one kept for the mensa wins; choosing one scope clears the other
  const curryA = data.dishes[0], curryB = { ...curryA, m: "b" };
  data.dishes.push(curryB);
  setFor(curryA, data, "fav", true, "here");
  assert.deepEqual([mineFor(curryA, data).favScope, mineFor(curryB, data).fav], ["here", false]);
  setFor(curryA, data, "r", 4, "all");
  assert.deepEqual([mineFor(curryA, data).rScope, mineFor(curryB, data).r], ["all", 4]); // every mensa: B too
  setFor(curryA, data, "r", 2, "here");
  assert.deepEqual([mineFor(curryA, data).r, mineFor(curryA, data).rScope, mineFor(curryB, data).r], [2, "here", 0]);
  setFor(curryA, data, "fav", true, "all");
  assert.deepEqual([mineFor(curryA, data).favScope, mineFor(curryB, data).favScope], ["all", "all"]);
  setFor(curryA, data, "fav", null);
  assert.equal(mineFor(curryB, data).fav, false);
  const sv = mensaView(data, { view: "today", sort: "price", favOnly: false, meal: "lunch", wday: "all", day: isoToday }, ctx);
  assert.ok(sv.includes('class="scopetag">here<'), "a rating only for this mensa is marked");
  const pop = scopeHtml(curryA, data, "r", 3);
  assert.ok(pop.includes('data-scope="here"') && pop.includes("Only at Mensa A") && pop.includes('data-scope="remove"'));
  data.dishes.pop();

  // Hide filters and the meal
  const hide = (h, d) => hiddenDish(d, { ...ctx, hide: h });
  const soup = { name: "Tagessuppe", line: "TAGESSUPPE", p: [3.5], veg: 1 }, buffet = { name: "Salat Buffet", line: "FRESH", p: [2.5], per: "100 g", veg: 2 };
  assert.deepEqual([hide({ soup: true }, soup), hide({ soup: true }, data.dishes[1])], [true, false]);
  assert.deepEqual([hide({ vegi: true }, soup), hide({ vegan: true }, soup), hide({ vegan: true }, curryA)], [true, false, true]);
  assert.equal(hide({ buffet: true }, buffet), true);
  assert.equal(hide({ dessert: true }, { name: "Schokoladenmousse", line: "Tagesdessert", p: [1.8] }), true);
  assert.equal(hide({ words: "burger, foo" }, data.dishes[1]), true);
  assert.deepEqual([hide({ min: 7 }, curryA), hide({ min: 8 }, curryA), hide({ max: 10 }, data.dishes[1]), hide({ min: 7 }, data.dishes[2])], [false, true, true, true]);
  assert.equal(hideCount({ soup: true, words: " ", min: 7, max: "" }), 2);
  assert.deepEqual(mealsFor("week", data, null, null), ["lunch", "dinner"]);
  assert.deepEqual(mealsFor("today", data, isoToday, "both"), ["lunch", "dinner"]);
  assert.deepEqual(mealsFor("mine", data, null, "dinner"), ["dinner"]);
  const hv = mensaView(data, { view: "week", sort: "price", favOnly: false, meal: null, wday: "all" }, { ...ctx, hide: { min: 10 } });
  assert.ok(hv.includes("Beef Burger") && !hv.includes("Veg Curry"), "the price range applies to This week");

  // What a dish is, and the Filters' tags: 1 only these (within food, or within soup/dessert/buffet), -1 hide
  const dish = (name, desc = "", veg = 0, allerg) => ({ name, desc, veg, p: [8], allerg });
  const poulet = dish("Poulet Cordon Bleu", "Pommes"), lachs = dish("Lachsfilet", "Reis"), rind = dish("Rinds-Geschnetzeltes"), thai = dish("Red Curry", "", 0, ["Fisch"]);
  assert.deepEqual([meatOf(poulet), meatOf(lachs), meatOf(rind), meatOf(thai)], [["pork", "poultry"], ["fish"], ["beef"], ["fish"]]);
  // the declaration wins: "Paniertes Schnitzel" is pork by "Schwein CH"; "Wildschwein-Entrecôte" is game by "Wild"
  assert.deepEqual([meatOf({ ...dish("Paniertes Schnitzel"), orig: "Schwein CH" }), meatOf({ ...dish("Wildschwein-Entrecôte"), orig: "Wild (Spanien)" }), meatOf(dish("Lammcurry"))], [["pork"], ["game"], ["game"]]);
  assert.deepEqual([meatOf(dish("Chicken Burger")), meatOf(dish("BBQ Burger")), meatOf(dish("Chicken Bowl", "Sushireis"))], [["poultry"], ["beef"], ["poultry"]]);
  assert.deepEqual([dietTags(dish("Planted Chicken", "", 2)), dietTags(soup)], [["vegan"], ["vegi"]]);
  assert.deepEqual([hide({ beef: -1 }, rind), hide({ beef: -1 }, lachs), hide({ fish: 1 }, lachs), hide({ fish: 1 }, rind)], [true, false, false, true]);
  assert.deepEqual([hide({ fish: 1, vegan: 1 }, buffet), hide({ vegi: 1 }, buffet), hide({ vegi: -1 }, buffet)], [false, false, false]); // vegan is vegetarian too
  assert.deepEqual([hide({ soup: 1, vegi: 1 }, soup), hide({ soup: 1 }, rind), hide({ trucks: 1 }, rind)], [false, true, true]);
  assert.equal(hide({ soup: -1, beef: true }, rind), true); // older true: hide
  assert.equal(hideCount({ beef: 1, fish: -1, vegi: 0 }), 2);
  // Filters → Mensas (1 only, -1 hide), one mensa from the map, the price slider's ends, the map's ♥ dishes
  const names = (f) => filtered(data, {}, { ...ctx, ...f }).map((d) => data.mensas[d.m].name);
  assert.deepEqual([...new Set(names({ hide: { mx: { "Mensa B": -1 } } }))], ["Mensa A"]);
  assert.deepEqual([...new Set(names({ hide: { mx: { "Mensa B": 1 } } }))], ["Mensa B"]);
  assert.deepEqual([...new Set(names({ one: "Mensa B", hide: { mx: { "Mensa B": -1 } } }))], ["Mensa B"]);
  assert.equal(hideCount({ mx: { "Mensa A": 1, "Mensa B": -1 } }), 2);
  assert.deepEqual([priceRange(data, 0), priceRange(data, 2)], [[7.5, 12.5], [14.5, 18.5]]);
  assert.deepEqual(favsAt(data, "Mensa B").map((d) => d.key), ["burger"]);
  const at = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d; };
  assert.deepEqual([mensaOpen("11:15–13:30", at(12, 0)), mensaOpen("11:15–13:30", at(13, 30)), mensaOpen(null)], [true, false, null]);
  // official hours per day: a date that isn't listed is closed; no "days" (an older file): the usual hours
  const mm = { hours: "11:00–14:00", days: { "2026-12-14": "11:15–14:00" } };
  assert.deepEqual([hoursOn(mm, "2026-12-14"), hoursOn(mm, "2026-12-13"), hoursOn({ hours: "11:00–14:00" }, "2026-12-13")], ["11:15–14:00", null, "11:00–14:00"]);
  const day = dishesAt(data, "Mensa B");
  assert.ok(day.every((d) => data.mensas[d.m].name === "Mensa B"));
  if (day[0]) assert.ok(miniCard(day[0], data, 0).includes(`href="./#dish=`));
  assert.ok(occHtml({ pct: 30 }).includes("30% · quiet") && occHtml({ pct: 90 }).includes("full") && occHtml({ pct: null }) === "");
  const ft = { places: { p: { uni: "eth", campus: "Zentrum" } }, trucks: { a: { name: "A", tags: ["vegan"] }, b: { name: "B", tags: [] } },
    visits: [{ t: "a", place: "p" }, { t: "b", place: "p" }] };
  const tv = (h) => truckVisits(ft, {}, { uni: "both", campuses: [], hide: h }).map((v) => v.t).join("");
  assert.deepEqual([tv({}), tv({ vegan: 1 }), tv({ beef: 1 }), tv({ trucks: -1 }), tv({ soup: 1 }), tv({ trucks: 1 })], ["ab", "a", "ab", "", "", "ab"]);
  delete globalThis.localStorage;
}
console.log("logic ok");
