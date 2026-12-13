"""This week's and next week's mensa menus, with a photo per dish, to site/data/menus.json. Run by fetch_live.sh
a few times a day.

ETH: ETH's own menu service, as used by ethz.ch's mensa pages and the open-source MensaZH app
(github.com/fflopsi/mensa-zh, ETHMensaProvider.kt):
  GET https://idapps.ethz.ch/cookpit-pub-services/v1/weeklyrotas?client-id=ethz-wcms&lang=de&rs-first=0&rs-size=150
      &valid-after=<monday>
  → "weekly-rota-array": [{"facility-id", "valid-from", "valid-to", "day-of-week-array": [{"day-of-week-code" (1 = Mon),
    "opening-hour-array": [{"meal-time-array": [{"name" (Mittag / Abend), "line-array": [{"name" (the counter),
    "meal": {"name", "description", "meal-price-array": [{"price", "customer-group-desc", "customer-group-position"}],
    "meal-class-array": [{"desc"}], "allergen-array": [{"desc"}], "image-url"}}]}]}]}]}]
  A photo is "image-url" plus ?client-id=ethz-wcms.

UZH: its mensas are run by ZFV, whose menus (and their photos) are published by FOOD2050, the menu plans embedded on
zfv.ch's mensa pages (e.g. zfv.ch/de/essen-gehen/mensa-uzh-irchel). No key: these are public Next.js pages, and the
data they render is in the page as React server component records (rsc.py reads them).
  GET https://app.food2050.ch/de/zfv/<location>/<outlet>/menu/week/<mittagsverpflegung|abendverpflegung>?week=&year=
  → props "outlet": {"menuChannel": {"calendar": {"week": {"daily": [{"from": {"dateLocal"}, "menuItems": [
    {"category": {"name"} (the line), "detailUrl", "served": {"name", "description", "isVegan", "isVegetarian",
    "allergens": [{"externalId"}], "stats": {"legacyClimateImpact": {"rating"}, "legacyHealthRating": {"isBalanced"}}}}
    ]}]}}}}
  Each dish's detailUrl (the dish's own page) adds props "menuItem": {"served": {"imageUrl", "ingredientList",
  "allergens"/"traceAllergens": [{"name"}], "stats": {"servingWeight", "energy", "protein", … : {"amountTotal"}}},
  "prices": [{"amount", "priceCategory": {"name"}}]}. Those pages are kept in uzh_dishes.json, so a run only loads
  the ones it hasn't got (or today's and later ones, once a day; and the next three days' every 4 hours while one
  still has no photo).

Writes {"v", "generated", "weeks": [monday, …], "mensas": {id: {"name", "campus", "building", "meal", "hours", "link",
"uni", "days": {date: "11:15–14:00"} (the days of the two weeks it serves this meal; a missing date: closed)}}, "dishes": [{"m": mensa id, "date", "meal": "lunch"|"dinner", "line", "name", "desc", "p": [student, staff,
external] (CHF, null where not sold to that group), "per": "100 g" for a buffet priced by weight | null, "veg": 0 | 1
vegetarian | 2 vegan, "img": url|null, "key": dish key, and where known "allerg": [allergen], "trace": [may contain],
"ingr": ingredients (when not the same as desc), "orig": the meat and fish declaration ("Schwein CH"), "nutri": {"g", "kcal", "protein", "carbs", "fat", "sugar", "salt",
"fibre"} per portion, "climate": "low"|"medium"|"high", "bal": balanced meal}]}. Sold-out and closed lines are left
out. A source that doesn't answer keeps its dishes from the previous file.
It keeps site/data/menu_history.json {key: [[date, mensa id, name], …]} (the last 400 days): how often a dish comes
back, and the names it came under.

The dish key recognises a dish that comes back under a slightly different name: the main line's words, lower case,
without accents, filler words and plurals, with a few German/English pairs made one word, sorted. The site compares
keys word by word (mensa.js sameDish) for near matches.
"""
import datetime as dt
import json
import re
import sys
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import rsc

ZH = ZoneInfo("Europe/Zurich")
DATA = Path(__file__).resolve().parent.parent / "site" / "data"
API = ("https://idapps.ethz.ch/cookpit-pub-services/v1/weeklyrotas?client-id=ethz-wcms&lang=de&rs-first=0&rs-size=150"
       "&valid-after={monday}")
HISTORY_DAYS = 400
HISTORY_VERSION = 2  # raise when dish_key changes
FORMAT = 4  # menus.json's "v": raise when the output changes, and fetch_live.sh's check with it, to fetch again at once
ETH_PAGE = "https://ethz.ch/de/campus/erleben/gastronomie-und-einkaufen/gastronomie/restaurants-und-cafeterias/"
UA = "Mozilla/5.0 (compatible; eth-room-finder; +https://polyuni.github.io/finder/)"

# (facility id, meal) → name, campus, building (ETH's own: cookpit-pub-services/v1/facilities "building"), usual opening
# times (shown only for a day the menu service gives none: it gives each day's own, see parse_eth), page.
ETH = {
    (8, "lunch"): ("Archimedes", "Zentrum", "GLC", "11:00–14:00", "zentrum/archimedes"),
    (3, "lunch"): ("Clausiusbar", "Zentrum", "CLA", "11:00–14:00", "zentrum/clausiusbar"),
    (5, "lunch"): ("Dozentenfoyer", "Zentrum", "HG", "11:30–13:30", "zentrum/dozentenfoyer"),
    (7, "lunch"): ("food&lab", "Zentrum", "CAB", "11:30–13:30", "zentrum/food-lab"),
    (9, "lunch"): ("Polyterrasse", "Zentrum", "MM", "11:15–14:00", "zentrum/mensa-polyterrasse"),
    (9, "dinner"): ("Polyterrasse", "Zentrum", "MM", "17:30–19:30", "zentrum/mensa-polyterrasse"),
    (10, "lunch"): ("Polysnack", "Zentrum", "HG", "11:00–13:30", "zentrum/polysnack"),
    (11, "lunch"): ("Tannenbar", "Zentrum", "ML", "11:30–13:30", "zentrum/tannenbar"),
    (14, "lunch"): ("Alumni quattro Lounge", "Hönggerberg", "HIL", "11:00–16:00", "hoenggerberg/alumni-quattro-lounge"),
    (14, "dinner"): ("Alumni quattro Lounge", "Hönggerberg", "HIL", "16:00–20:00", "hoenggerberg/alumni-quattro-lounge"),
    (16, "lunch"): ("Mendokoro", "Hönggerberg", "HPI", "11:15–14:00", "hoenggerberg/mendokoro"),
    (19, "lunch"): ("food market", "Hönggerberg", "HPR", "11:15–13:45", "hoenggerberg/food-market-pizza-pasta"),
    (20, "lunch"): ("FUSION meal", "Hönggerberg", "HCI", "11:00–14:00", "hoenggerberg/fusion-meal"),
    (22, "lunch"): ("Rice Up!", "Hönggerberg", "HIT", "10:30–14:30", "hoenggerberg/rice-up"),
    (23, "lunch"): ("Octavo", "Oerlikon", "OCT", "11:30–13:30", "oerlikon/octavo"),
}

# UZH: (FOOD2050 location, outlet, meal) → name, campus, building (site/logic.js UZH_BUILDINGS: MEN is Künstlergasse 10,
# PLM Plattenstrasse 14, Y21 Winterthurerstrasse 190 (OSM puts the mensa there)), serving times in the lecture period (uzh_hours: the rest).
F2050 = "https://app.food2050.ch/de/zfv/{loc}/{outlet}/menu/week/{meal}"
F2050_MEAL = {"lunch": "mittagsverpflegung", "dinner": "abendverpflegung"}
UZH = {
    ("universitat-zurich~campus-zentrum", "obere-mensa", "lunch"): ("Obere Mensa", "Zentrum", "MEN", "11:00–14:30"),
    ("universitat-zurich~campus-zentrum", "untere-mensa", "lunch"): ("Untere Mensa", "Zentrum", "MEN", "11:00–14:30"),
    ("universitat-zurich~campus-zentrum", "untere-mensa", "dinner"): ("Untere Mensa", "Zentrum", "MEN", "17:00–19:00"),
    ("universitat-zurich~platte-14", "platte-14", "lunch"): ("Platte 14", "Zentrum", "PLM", "11:00–13:30"),
    ("universitat-zurich~campus-irchel", "mensa", "lunch"): ("Mensa Irchel", "Irchel", "Y21", "11:00–14:00"),
}
# UZH's lecture periods ("Hauptsemester", uzh.ch/de/studies/dates/dates.html); the rest is "Zwischensemester".
# ZFV's pages (zfv.ch/de/essen-gehen/obere-mensa-uzh, untere-mensa-uzh, platte-14, mensa-uzh-irchel), Mon–Fri:
#   Obere Mensa: lecture period 11:00–14:30, closed in between; Untere Mensa: 11:00–14:30 and, in the lecture period
#   only, 17:00–19:00; both closed for the Christmas break (Betriebsferien). Platte 14 11:00–13:30, Irchel 11:00–14:00.
# Check each year.
UZH_LECTURES = [("2026-09-14", "2026-12-19"), ("2027-02-22", "2027-06-04"), ("2027-09-20", "2027-12-23"),
                ("2028-02-21", "2028-06-02"), ("2028-09-18", "2028-12-22"), ("2029-02-19", "2029-06-01")]
UZH_BREAKS = [("2026-12-21", "2027-01-03")]  # Obere and Untere Mensa: Betriebsferien


def uzh_hours(outlet, meal, day):
    """A UZH mensa's serving hours for this meal on this day, or None (closed)."""
    if day.weekday() >= 5:
        return None
    d = day.isoformat()
    lectures = any(a <= d <= b for a, b in UZH_LECTURES)
    if outlet in ("obere-mensa", "untere-mensa") and any(a <= d <= b for a, b in UZH_BREAKS):
        return None
    if outlet == "obere-mensa" or (outlet == "untere-mensa" and meal == "dinner"):
        return UZH[next(k for k in UZH if k[1] == outlet and k[2] == meal)][3] if lectures else None
    return UZH[next(k for k in UZH if k[1] == outlet and k[2] == meal)][3]


UZH_CACHE = DATA / "uzh_dishes.json"
MAX_DETAILS = 240  # dish pages one run loads at most (two weeks are ~170); the rest follow in the next runs
# Names of the 14 declared allergens, for a dish whose own page didn't load (its week only gives the codes)
ALLERGENS = {
    "cerealsContainingGluten": "Glutenhaltiges Getreide", "crustaceans": "Krebstiere", "eggs": "Eier",
    "fish": "Fisch", "peanuts": "Erdnüsse", "soybeans": "Soja", "milk": "Milch", "nuts": "Schalenfrüchte",
    "celery": "Sellerie", "mustard": "Senf", "sesame": "Sesam", "sesameSeeds": "Sesam",
    "sulphites": "Schwefeldioxid und Sulfite", "lupin": "Lupinen", "molluscs": "Weichtiere",
    "wheat": "Weizen", "rye": "Roggen", "barley": "Gerste", "oats": "Hafer", "spelt": "Dinkel", "kamut": "Kamut",
    "almonds": "Mandeln", "hazelnuts": "Haselnüsse", "walnuts": "Baumnüsse", "cashews": "Cashewnüsse",
    "pecanNuts": "Pekannüsse", "brazilNuts": "Paranüsse", "pistachioNuts": "Pistazien", "macadamiaNuts": "Macadamianüsse",
}
CLOSED = re.compile(r"geschlossen|closed|kein angebot|ausverkauft|sold out", re.I)

STOP = set("""mit und an auf dazu oder vom von der die das den dem des im in ein eine einem einer nach art aus zum zur
with and on of the a an in from style served or et au aux la le les de du con al alla all""".split())
SAME = {"poulet": "chicken", "huhn": "chicken", "hahn": "chicken", "hahnchen": "chicken", "pouletbrust": "chicken",
        "reis": "rice", "basmatireis": "rice", "jasminreis": "rice", "kartoffeln": "kartoffel", "potatoes": "kartoffel",
        "nudeln": "pasta", "teigwaren": "pasta", "rind": "beef", "rindfleisch": "beef", "schwein": "pork",
        "schweinefleisch": "pork", "fisch": "fish", "gemuse": "vegetable", "vegetables": "vegetable", "tofu": "tofu"}
SMALL = {"mit", "und", "an", "auf", "im", "in", "vom", "von", "der", "die", "das", "dazu", "oder", "al", "alla", "e",
         "con", "di", "de", "du", "la", "le", "and", "with", "of"}


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip()


def nice_name(name):
    """"TOFU RAGOUT MIT BBQ" → "Tofu Ragout mit BBQ": names written all in capitals, in the usual case. Words
    without a vowel (BBQ) stay as they are; mixed-case names aren't touched."""
    name = norm(name)
    if not name or name != name.upper() or not re.search(r"[A-ZÄÖÜ]{2}", name):
        return name

    def word(w, first):
        if not first and w.lower() in SMALL:
            return w.lower()
        # each part of "BBQ-SAUCE" on its own: one without a vowel (BBQ) stays in capitals
        return "-".join(p if not re.search(r"[AEIOUYÄÖÜ]", p) else p[:1] + p[1:].lower() for p in w.split("-"))
    parts = name.split(" ")
    return " ".join(word(w, i == 0) for i, w in enumerate(parts))


def meal_of(name):
    n = (name or "").lower()
    if any(w in n for w in ("mittag", "lunch", "pranzo")):
        return "lunch"
    if any(w in n for w in ("abend", "dinner", "cena")):
        return "dinner"
    return None


def words(name):
    """The words a dish name is compared by (see the module docstring)."""
    s = unicodedata.normalize("NFKD", (name or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    out = []
    for w in re.findall(r"[a-z]+", s):
        if w in STOP or len(w) < 3:
            continue
        w = SAME.get(w, w)
        if len(w) > 4 and w.endswith("en") and w not in SAME.values():
            w = w[:-1]  # plural-ish: "spatzlen"/"spatzle", "tomaten"/"tomate"
        if w not in out:
            out.append(w)
    return out


def dish_key(name, veg=0):
    """veg 1/2 adds "vegi"/"vegan": the meat and the vegetarian dish often share a name (Kara Ninniku Ramen with
    Poulet or with Planted), and must not share a rating."""
    w = words(name)
    tag = {1: "vegi", 2: "vegan"}.get(veg)
    if tag and not ({"vegi", "vegan", "vegetarisch"} & set(w)):
        w.append(tag)
    return " ".join(sorted(w))


def by_group(pairs):
    """[(customer group name, price)] in their order → [student, staff, external], by the group's name; groups
    with another name fill the gaps in order."""
    out, rest = [None, None, None], []
    for desc, price in pairs:
        d = (desc or "").lower()
        i = 0 if "stud" in d else 1 if any(w in d for w in ("mitarb", "staff", "intern", "angest", "doz")) \
            else 2 if any(w in d for w in ("extern", "gäst", "gast", "guest")) else None
        if i is None or out[i] is not None:
            rest.append(price)
        else:
            out[i] = price
    for v in rest:
        if None in out:
            out[out.index(None)] = v
    return [round(v, 2) if isinstance(v, (int, float)) else None for v in out]


def prices(arr):
    """ETH's meal-price-array → [student, staff, external]."""
    return by_group([(p.get("customer-group-desc"), p.get("price"))
                     for p in sorted(arr or [], key=lambda p: p.get("customer-group-position", 99))])


def per_weight(meal, counter):
    """"100 g" for a buffet sold by weight (its price is per 100 g, not a plate), else None."""
    unit = f"{meal.get('price-unit-desc') or ''} {meal.get('price-unit-desc-short') or ''}"
    if re.search(r"100\s*g|gramm", unit, re.I) or re.search(r"100\s*g", counter or "", re.I) \
            or re.search(r"buffet", meal.get("name") or "", re.I):
        return "100 g"
    return None


def veg(classes):
    d = " ".join((c.get("desc") or "").lower() for c in classes or [])
    return 2 if "vegan" in d else 1 if "vegetari" in d else 0


def eth_origin(m):
    """The meat and fish declaration: "Schwein (Schweiz), Fisch: Zucht (Vietnam)"; "" when there is none."""
    parts = []
    for key, label in (("meat-type-array", ""), ("fishing-method-array", "Fisch: ")):
        for t in m.get(key) or []:
            kind = norm((t or {}).get("desc"))
            where = ", ".join(norm(o.get("desc")) for o in t.get("origin-array") or [] if isinstance(o, dict) and norm(o.get("desc")))
            if kind:
                parts.append(f"{label}{kind}{f' ({where})' if where else ''}")
    return ", ".join(dict.fromkeys(parts))


def parse_eth(root, monday, hours=None):
    """One week's answer → [dish]. Days of rotas that don't cover this week, unknown mensas, and "closed" lines are skipped.
    hours: filled with each mensa's serving times per day, {mensa id: {date: "11:15–14:00"}} (the meal's time-from/to)."""
    out = []
    for rota in root.get("weekly-rota-array") or []:
        try:
            if not dt.date.fromisoformat(rota["valid-from"]) <= monday <= dt.date.fromisoformat(rota["valid-to"]):
                continue
        except (KeyError, ValueError):
            continue
        fid = rota.get("facility-id")
        for day in rota.get("day-of-week-array") or []:
            code = day.get("day-of-week-code")
            if not isinstance(code, int) or not 1 <= code <= 7:
                continue
            date = (monday + dt.timedelta(code - 1)).isoformat()
            for oh in day.get("opening-hour-array") or []:
                for mt in oh.get("meal-time-array") or []:
                    meal = meal_of(mt.get("name"))
                    if (fid, meal) not in ETH:
                        continue
                    if hours is not None and mt.get("time-from") and mt.get("time-to"):
                        hours.setdefault(f"eth:{fid}:{meal}", {})[date] = f"{mt['time-from']}–{mt['time-to']}"
                    for line in mt.get("line-array") or []:
                        m = line.get("meal")
                        if not m or not (m.get("name") or "").strip():
                            continue
                        name = nice_name(m["name"])
                        if CLOSED.search(name):
                            continue
                        img = m.get("image-url")
                        v = veg(m.get("meal-class-array"))
                        dish = {
                            "m": f"eth:{fid}:{meal}", "date": date, "meal": meal, "line": (line.get("name") or "").strip(),
                            "name": name, "desc": norm(m.get("description")),
                            "p": prices(m.get("meal-price-array")), "veg": v,
                            "img": f"{img}{'&' if '?' in img else '?'}client-id=ethz-wcms" if img else None,
                            "per": per_weight(m, line.get("name")),
                            "key": dish_key(name, v),
                        }
                        allerg = [norm(a.get("desc")) for a in m.get("allergen-array") or [] if norm(a.get("desc"))]
                        if allerg:
                            dish["allerg"] = allerg
                        if eth_origin(m):
                            dish["orig"] = eth_origin(m)
                        out.append(dish)
    return out


# ---- UZH (FOOD2050)

def uzh_id(outlet, meal):
    return f"uzh:{outlet}:{meal}"


def parse_uzh_week(outlet, mid, meal):
    """A FOOD2050 week page's "outlet" prop → [dish] (no photo or prices yet: those are on each dish's own page,
    the dish's "_detail"). Weekend days without dishes simply have none."""
    try:
        days = outlet["menuChannel"]["calendar"]["week"]["daily"]
    except (KeyError, TypeError):
        return []
    out = []
    for day in days or []:
        date = (((day or {}).get("from") or {}).get("dateLocal") or "")[:10]
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", date):
            continue
        for it in day.get("menuItems") or []:
            if not isinstance(it, dict):
                continue
            s = it.get("served") if isinstance(it.get("served"), dict) else {}
            name = nice_name(s.get("name"))
            if not name or CLOSED.search(name):
                continue
            v = 2 if s.get("isVegan") else 1 if s.get("isVegetarian") else 0
            stats = s.get("stats") if isinstance(s.get("stats"), dict) else {}
            climate = ((stats.get("legacyClimateImpact") or {}).get("rating") or "").lower()
            health = stats.get("legacyHealthRating") or {}
            line = ((it.get("category") or {}).get("name") if isinstance(it.get("category"), dict) else "") or ""
            dish = {"m": mid, "date": date, "meal": meal, "line": line.strip(), "name": name,
                    "desc": norm(s.get("description")), "p": [None, None, None], "veg": v, "img": None, "per": None,
                    "key": dish_key(name, v), "_detail": it.get("detailUrl")}
            allerg = [ALLERGENS[a["externalId"]] for a in s.get("allergens") or []  # unknown codes: left out
                      if isinstance(a, dict) and a.get("externalId") in ALLERGENS]
            if allerg:
                dish["allerg"] = allerg
            if climate in ("low", "medium", "high"):
                dish["climate"] = climate
            if isinstance(health, dict) and health.get("isBalanced") is not None:
                dish["bal"] = bool(health["isBalanced"])
            out.append(dish)
    return out


def num(field, nd=1):
    try:
        v = float((field or {}).get("amountTotal") if isinstance(field, dict) else field)
    except (TypeError, ValueError):
        return None
    return round(v) if nd == 0 else round(v, nd)


def parse_uzh_detail(item):
    """A dish page's "menuItem" prop → what it adds to the week's dish: "img", "p", "allerg", "trace", "ingr", "nutri"."""
    s = item.get("served") if isinstance(item.get("served"), dict) else {}
    out = {"img": s.get("imageUrl") or None}
    pairs = []
    for p in item.get("prices") or []:
        try:
            pairs.append(((p.get("priceCategory") or {}).get("name"), float(p.get("amount"))))
        except (TypeError, ValueError, AttributeError):
            continue
    out["p"] = by_group(pairs)
    for key, src in (("allerg", "allergens"), ("trace", "traceAllergens")):
        names = [norm(a.get("name")) for a in s.get(src) or [] if isinstance(a, dict) and norm(a.get("name"))]
        if names:
            out[key] = names
    if norm(s.get("ingredientList")):
        out["ingr"] = norm(s.get("ingredientList"))
    if norm(s.get("originDeclaration")):
        out["orig"] = norm(s.get("originDeclaration"))  # "Schwein CH"
    st = s.get("stats") if isinstance(s.get("stats"), dict) else {}
    weight = (st.get("servingWeight") or {}).get("amount") if isinstance(st.get("servingWeight"), dict) else None
    nutri = {"g": num(weight, 0), "kcal": num(st.get("energy"), 0), "protein": num(st.get("protein")),
             "carbs": num(st.get("carbohydrates")), "fat": num(st.get("fat")), "sugar": num(st.get("sugar")),
             "salt": num(st.get("salt")), "fibre": num(st.get("fibers"))}
    nutri = {k: v for k, v in nutri.items() if v is not None}
    if nutri.get("kcal"):
        out["nutri"] = nutri
    return out


def apply_detail(dish, det):
    """The dish with its page's data; the description stays the week's, ingredients only when they say more."""
    for k in ("img", "allerg", "trace", "nutri", "orig"):
        if det.get(k):
            dish[k] = det[k]
    if any(v is not None for v in det.get("p") or []):
        dish["p"] = det["p"]
    if det.get("ingr") and det["ingr"].lower() != dish["desc"].lower():
        dish["ingr"] = det["ingr"]
    return dish


def detail_date(url):
    m = re.search(r"/(\d{4}-\d\d-\d\d)(?:\?|$)", url or "")
    return m.group(1) if m else None


def due(entry, date, today, now):
    """Whether a dish page must be loaded (again): never seen; or today or later and a day old; or still without a
    photo, in the next three days, and four hours old (photos come when it's cooked). Earlier days stay as they were."""
    if not entry:
        return True
    if date < today.isoformat():
        return False
    try:
        age = now - dt.datetime.fromisoformat(entry["t"])
    except (KeyError, ValueError, TypeError):
        return True
    if age > dt.timedelta(hours=20):
        return True
    soon = date <= (today + dt.timedelta(3)).isoformat()
    return soon and not (entry.get("d") or {}).get("img") and age > dt.timedelta(hours=4)


def fetch_html(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")


def fetch_uzh(weeks, today, now, get=fetch_html):
    """The UZH mensas' dishes for these weeks → (dishes, [(mensa id, monday) that failed])."""
    try:
        cache = json.loads(UZH_CACHE.read_text())
    except (OSError, ValueError):
        cache = {}
    dishes, failed = [], []
    for (loc, outlet, meal), _ in UZH.items():
        mid = uzh_id(outlet, meal)
        for mon in weeks:
            year, week, _ = mon.isocalendar()
            url = F2050.format(loc=loc, outlet=outlet, meal=F2050_MEAL[meal]) + f"?week={week}&year={year}"
            try:
                o = rsc.find(rsc.records(get(url)), "outlet")
            except Exception as e:  # one mensa or week failing keeps the rest
                print(f"UZH {mid} week {week}: {e}", file=sys.stderr)
                failed.append((mid, mon))
                continue
            if o is None:
                print(f"UZH {mid} week {week}: no menu in the page", file=sys.stderr)
                failed.append((mid, mon))
                continue
            end = (mon + dt.timedelta(7)).isoformat()
            dishes += [d for d in parse_uzh_week(o, mid, meal) if mon.isoformat() <= d["date"] < end]

    # the dishes' own pages: today's first, then the coming days, then this week's past days
    todo = [d["_detail"] for d in dishes if d.get("_detail") and due(cache.get(d["_detail"]), d["date"], today, now)]
    todo = sorted(set(todo), key=lambda u: (detail_date(u) < today.isoformat(), detail_date(u) or ""))[:MAX_DETAILS]

    def load(u):
        try:
            item = rsc.find(rsc.records(get(u)), "menuItem")
            return u, parse_uzh_detail(item) if isinstance(item, dict) else None
        except Exception as e:
            print(f"UZH dish {u}: {e}", file=sys.stderr)
            return u, None
    with ThreadPoolExecutor(max_workers=6) as pool:
        for u, det in pool.map(load, todo):
            if det is not None:
                cache[u] = {"t": now.isoformat(), "d": det}
    for d in dishes:
        entry = cache.get(d.pop("_detail", None) or "")
        if entry:
            apply_detail(d, entry.get("d") or {})
    keep = (today - dt.timedelta(21)).isoformat()
    cache = {u: e for u, e in cache.items() if (detail_date(u) or "") >= keep}
    tmp = UZH_CACHE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(UZH_CACHE)
    print(f"UZH: {len(dishes)} dishes, {len(todo)} dish pages loaded", file=sys.stderr)
    return dishes, failed


def carried_over(previous, failed):
    """The previous file's dishes of the sources (and weeks) that didn't answer this time."""
    out = []
    for src, mon in failed:
        start, end = mon.isoformat(), (mon + dt.timedelta(7)).isoformat()
        out += [d for d in previous if start <= d.get("date", "") < end
                and (d.get("m") == src or (src == "eth" and str(d.get("m", "")).startswith("eth:")))]
    return out


def mondays(today):
    mon = today - dt.timedelta(today.weekday())
    return [mon, mon + dt.timedelta(7)]


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "eth-room-finder", "Accept": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=30))


def update_history(history, dishes, today):
    """Add today's and earlier dishes of the fetched weeks (not future ones: they may still change), drop old ones."""
    for d in dishes:
        if d["date"] > today.isoformat() or not d["key"]:
            continue
        seen = history.setdefault(d["key"], [])
        entry = [d["date"], d["m"], d["name"]]
        if entry not in seen:
            seen.append(entry)
    cut = (today - dt.timedelta(HISTORY_DAYS)).isoformat()
    for k in list(history):
        history[k] = sorted(e for e in history[k] if e[0] >= cut)
        if not history[k]:
            del history[k]
    return history


def mensas(weeks=(), eth_hours=None, previous=None, today=None):
    """Every mensa, with "days": the dates of these weeks it serves this meal and when (ETH: the menu service's own
    times, kept from the previous file for a week that didn't load; UZH: uzh_hours), and "hours": today's (or the next
    day's) times, else the usual ones."""
    dates = [m + dt.timedelta(i) for m in weeks for i in range(7)]
    out = {f"eth:{fid}:{meal}": {"name": n, "campus": c, "building": b, "meal": meal, "hours": h, "link": ETH_PAGE + slug,
                                 "uni": "eth", "days": dict((previous or {}).get(f"eth:{fid}:{meal}", {}).get("days") or {})}
           for (fid, meal), (n, c, b, h, slug) in ETH.items()}
    for mid, days in (eth_hours or {}).items():
        if mid in out:
            out[mid]["days"].update(days)
    for m in out.values():  # only these weeks
        m["days"] = {d: h for d, h in sorted(m["days"].items()) if d in {x.isoformat() for x in dates}}
    out.update({uzh_id(outlet, meal): {"name": n, "campus": c, "building": b, "meal": meal, "hours": h, "uni": "uzh",
                                       "link": F2050.format(loc=loc, outlet=outlet, meal=F2050_MEAL[meal]),
                                       "days": {d.isoformat(): x for d in dates if (x := uzh_hours(outlet, meal, d))}}
                for (loc, outlet, meal), (n, c, b, h) in UZH.items()})
    if today:
        for m in out.values():
            nxt = next((h for d, h in sorted(m["days"].items()) if d >= today.isoformat()), None)
            m["hours"] = nxt or m["hours"]
    return out


def main():
    now = dt.datetime.now(ZH)
    today = now.date()
    weeks, dishes, failed, eth_hours = mondays(today), [], [], {}
    for mon in weeks:
        try:
            dishes += parse_eth(fetch(API.format(monday=mon)), mon, eth_hours)
        except Exception as e:  # one week or source failing keeps the rest
            print(f"ETH menus for the week of {mon}: {e}", file=sys.stderr)
            failed.append(("eth", mon))
    uzh, uzh_failed = fetch_uzh(weeks, today, now)
    dishes += uzh
    failed += uzh_failed
    try:
        prev_file = json.loads((DATA / "menus.json").read_text())
        previous, prev_mensas = prev_file.get("dishes") or [], prev_file.get("mensas") or {}
    except (OSError, ValueError, AttributeError):
        previous, prev_mensas = [], {}
    dishes += carried_over(previous, failed)
    if not dishes:
        sys.exit("no menus answered, keeping the previous file")
    out = {"v": FORMAT, "generated": now.isoformat(), "weeks": [m.isoformat() for m in weeks], "mensas": mensas(weeks, eth_hours, prev_mensas, today),
           "dishes": sorted(dishes, key=lambda d: (d["date"], d["m"], d["line"]))}
    tmp = DATA / "menus.json.tmp"
    tmp.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(DATA / "menus.json")
    hist_file = DATA / "menu_history.json"
    try:
        history = json.loads(hist_file.read_text())
    except (OSError, ValueError):
        history = {}
    if history.get("_v") != HISTORY_VERSION:  # keys made another way: start again (this week's past days come back now)
        history = {}
    history.pop("_v", None)
    tmp = DATA / "menu_history.json.tmp"
    tmp.write_text(json.dumps({"_v": HISTORY_VERSION, **update_history(history, dishes, today)}, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(hist_file)
    print(f"menus: {len(dishes)} dishes, {sum(1 for d in dishes if d['img'])} with a photo")


if __name__ == "__main__":
    main()
