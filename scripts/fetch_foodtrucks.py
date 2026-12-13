"""The food trucks on campus this week, to site/data/foodtrucks.json. Run by fetch_live.sh every 3 hours.

Two sources, both Craftplaces' data (the plans ETH and UZH sponsor):

1. Craftplaces' API, one key per point (a "dip": the trucks within a few hundred metres of it), in the secret
   CRAFTPLACES_DIPS as "polyterrasse=<key>,hoenggerberg=<key>,irchel=<key>" (never in the repo or the data):
     GET https://api.craftplaces.com/api/v1/dip/<key>/week
     → {"result": [{"name" (the spot), "description" (a note: "direkt auf der Terrasse"), "skip" (cancelled),
       "sold_out", "date": {"start": {"date": ISO}, "end": {"date"}}, "vendor": {"slug", "name": {"short", "long"},
       "offer" (what it serves), "tags": ["vegan", "vegetarian", "asian", …], "payments": ["pay_cash", …]},
       "location": {"address": {"formated", "zipcode"}, "position": {"latitude", "longitude"}},
       "logo": {"url": {"europe"}}}]}
   The schedule comes from here when it answers: more trucks than the pages (the Zentralbibliothek's, ETH Zentrum
   on Rämistrasse), cancellations, exact positions, payments, food tags.

2. foodtrucks-schweiz.ch's public location pages, for each truck's description and photos (the API has neither),
   and the schedule when the API has no key or doesn't answer:
     GET https://www.foodtrucks-schweiz.ch/trucks/location/<zuerich-polyterrasse|zuerich-hoenggerberg|zuerich-uni-irchel>
     → <div class="tourData"> the next 7 days, one entry per visit:
         <div class="foodtruckLogo"><img src="logo"></div>
         <div class="foodtruckInfo"><span class="date"><strong>Montag 11:00 bis 14:00 Uhr</strong></span>
           <span class="truck"><strong>Name</strong>, what it serves</span>
           <span class="location">14.12.2026 - Magistrale Eingang zum Y14 , 8057 Zürich</span></div>
       <div class="truckList"> the trucks that come often: <img alt="Logo Name">, <h3>Name</h3>, <p>about the truck</p>,
         <div class="foodtruckImages"><img src="photo">…
   A truck is matched by its name (the pages use the API's vendor name.long).

Neither publishes menus or prices: a truck is what it serves, its description and photos.

Writes {"v", "generated", "src": {point: "api"|"page"|"kept"}, "places": {id: {"name", "uni" (eth|uzh|both),
"campus", "building", "addr", "link"}}, "trucks": {id: {"name", "what", "about", "logo", "photos": [url],
"tags": ["vegan"|"vegetarian"], "pay": ["cash", "card", "twint", …], "seen"}}, "visits": [{"t": truck id, "place",
"date", "from", "to", "where", "note"?, "pos": [lat, lon]?, "sold"?: true}]}. A visit goes to the place its address
is at (the Polyterrasse point also lists a Hönggerberg one). A point that doesn't answer keeps its visits from the
previous file; a truck keeps its description and photos once seen.
"""
import datetime as dt
import html
import json
import math
import os
import re
import sys
import unicodedata
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

ZH = ZoneInfo("Europe/Zurich")
DATA = Path(__file__).resolve().parent.parent / "site" / "data"
FORMAT = 2  # foodtrucks.json's "v": raise when the output changes, and fetch_live.sh's check with it
UA = "Mozilla/5.0 (compatible; eth-room-finder; +https://polyuni.github.io/finder/)"
PAGE = "https://www.foodtrucks-schweiz.ch/trucks/location/{slug}"
API = "https://api.craftplaces.com/api/v1/dip/{key}/week"

# the three points: page on foodtrucks-schweiz.ch, and the place a visit goes to when its address says nothing else
POINTS = {"polyterrasse": "zuerich-polyterrasse", "hoenggerberg": "zuerich-hoenggerberg", "irchel": "zuerich-uni-irchel"}
# place id → name, uni, campus, building for the site's campus filter, address, centre (a position farther than
# 2 km from it is a typo in the data: left out), the page linked to
PLACES = {
    "polyterrasse": ("Polyterrasse", "eth", "Zentrum", "HG", "Leonhardstrasse 34, 8001 Zürich", (47.37627, 8.54670), "zuerich-polyterrasse"),
    "eth-zentrum": ("ETH Zentrum", "eth", "Zentrum", "HG", "Rämistrasse 101, 8092 Zürich", (47.37640, 8.54800), "zuerich-polyterrasse"),
    "zb": ("Zentralbibliothek", "both", "Zentrum", None, "Zähringerplatz 6, 8001 Zürich", (47.37400, 8.54520), "zuerich-polyterrasse"),
    "hoenggerberg": ("Hönggerberg", "eth", "Hönggerberg", "HPH", "Wolfgang-Pauli-Strasse 14, 8049 Zürich", (47.40850, 8.50800), "zuerich-hoenggerberg"),
    "irchel": ("Irchel Magistrale", "uzh", "Irchel", "Y14", "Winterthurerstrasse 190, 8057 Zürich", (47.39700, 8.54930), "zuerich-uni-irchel"),
}
# postcode of a visit's address → the place it is really at
POSTCODE = {"8049": "hoenggerberg", "8093": "hoenggerberg", "8057": "irchel", "8051": "irchel"}
PAY = {"pay_cash": "cash", "pay_creditcard": "credit card", "pay_debitcard": "debit card", "pay_twint": "TWINT",
       "pay_apple": "Apple Pay", "pay_google": "Google Pay", "pay_lunchcheck": "Lunch-Check", "pay_reka": "Reka"}
VEG_TAGS = ("vegan", "vegetarian")


def place_of(addr, point):
    """The place a visit's address is at; the point it was listed under when the address doesn't say."""
    pc = re.search(r"\b(\d{4})\s+\S", addr or "")
    if pc and pc.group(1) in POSTCODE:
        return POSTCODE[pc.group(1)]
    if re.search(r"Leonhardstr", addr or "", re.I):
        return "polyterrasse"
    if re.search(r"Chorgasse|Zähringer", addr or "", re.I):
        return "zb"
    return "eth-zentrum" if point == "polyterrasse" else point


def km(a, b):
    dy = (a[0] - b[0]) * 111.2
    dx = (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0]))
    return math.hypot(dx, dy)


VISIT = re.compile(r'<div class="foodtruckLogo"[^>]*>\s*(?:<img[^>]*src="([^"]*)"[^>]*>)?\s*</div>\s*'
                   r'<div class="foodtruckInfo">\s*<span class="date">(.*?)</span>\s*<span class="truck">(.*?)</span>\s*'
                   r'<span class="location">(.*?)</span>', re.S)
KNOWN = re.compile(r'<div class="foodtruckLogo"[^>]*>\s*(?:<img[^>]*src="([^"]*)"[^>]*>)?\s*</div>\s*'
                   r'<div class="foodtruckInfo">\s*<h3>(.*?)</h3>\s*(?:<p>(.*?)</p>)?\s*(?:<div class="foodtruckImages">(.*?)</div>\s*</div>)?', re.S)
TIME = re.compile(r"(\d{1,2})[:.](\d{2})\s*bis\s*(\d{1,2})[:.](\d{2})")
WHERE = re.compile(r"^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(.*)$", re.S)


def text(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()


def truck_id(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "truck"


def https(u):
    """Their logos and photos, over https (the http ones are mixed content on our https page)."""
    u = html.unescape(u or "").strip()
    return ("https://" + u[len("http://"):]) if u.startswith("http://") else u or None


def tidy_what(s):
    """'Braten Brot ( Bra-Bro) ,Hot Dog, Burger' → 'Braten Brot (Bra-Bro), Hot Dog, Burger'; no trailing comma"""
    s = re.sub(r"\s*,\s*", ", ", s)
    s = re.sub(r"\(\s+", "(", re.sub(r"\s+\)", ")", s))
    return s.strip(" ,;")


def tidy_where(s):
    """'Magistrale Eingang zum Y14 , 8057 Zürich' → 'Magistrale Eingang zum Y14, 8057 Zürich'"""
    s = re.sub(r"\s+,", ",", s)
    return re.sub(r"\s+", " ", s).strip(" ,")


def parse(page, point):
    """One location page → (visits, {truck id: info})."""
    visits, trucks = [], {}
    m = re.search(r'<div class="tourData">(.*?)(?:<div class="truckList">|$)', page, re.S)
    for logo, when, truck, where in VISIT.findall(m.group(1) if m else ""):
        t, w = TIME.search(text(when)), WHERE.match(text(where))
        name_m = re.search(r"<strong>(.*?)</strong>", truck, re.S)
        if not (t and w and name_m):
            continue
        name = text(name_m.group(1))
        what = tidy_what(text(truck[name_m.end():]))
        d, mo, y, addr = w.groups()
        addr = re.sub(r"-\s+", "-", tidy_where(addr))  # "Stefano- Franscini-Platz"
        tid = truck_id(name)
        visits.append({"t": tid, "place": place_of(addr, point),
                       "date": f"{int(y):04d}-{int(mo):02d}-{int(d):02d}",
                       "from": f"{int(t.group(1)):02d}:{t.group(2)}", "to": f"{int(t.group(3)):02d}:{t.group(4)}",
                       "where": addr})
        info = trucks.setdefault(tid, {"name": name})
        if what:
            info["what"] = what
        if https(logo):
            info["logo"] = https(logo)
    m = re.search(r'<div class="truckList">(.*)', page, re.S)
    for logo, name, about, imgs in KNOWN.findall(m.group(1) if m else ""):
        name = text(name)
        if not name:
            continue
        info = trucks.setdefault(truck_id(name), {"name": name})
        if text(about):
            info["about"] = text(about)
        if https(logo) and "logo" not in info:
            info["logo"] = https(logo)
        photos = [https(u) for u in re.findall(r'<img[^>]*src="([^"]*)"', imgs or "")]
        if photos:
            info["photos"] = [p for p in photos if p][:6]
    return visits, trucks


def norm(s):
    return re.sub(r"[^a-z0-9]+", "", unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower())


def hm(iso):
    """'2026-12-14T11:30:00+01:00' → ('2026-12-14', '11:30')"""
    t = dt.datetime.fromisoformat(iso).astimezone(ZH)
    return t.date().isoformat(), t.strftime("%H:%M")


def parse_api(answer, point):
    """One point's API answer → (visits, {truck id: info}). Cancelled visits are left out."""
    visits, trucks = [], {}
    for e in answer.get("result") or []:
        try:
            vendor, loc = e["vendor"], e.get("location") or {}
            name = text((vendor.get("name") or {}).get("long") or vendor.get("company") or "")
            date, start = hm(e["date"]["start"]["date"])
            _, end = hm(e["date"]["end"]["date"])
        except (KeyError, TypeError, ValueError):
            continue
        if not name or e.get("skip"):
            continue
        addr = re.sub(r"-\s+", "-", tidy_where(text((loc.get("address") or {}).get("formated") or "")))
        place = place_of(addr, point)
        what = tidy_what(text(vendor.get("offer") or ""))
        v = {"t": truck_id(name), "place": place, "date": date, "from": start, "to": end, "where": addr}
        note = text(e.get("description") or "")
        street = addr.split(",")[0].strip()
        # a note that only repeats the address, the spot or what the truck serves says nothing new
        if note and not any(x and (norm(x) in norm(note) or norm(note) in norm(x)) for x in (addr, street, name, what)):
            v["note"] = note
        try:
            pos = (float(loc["position"]["latitude"]), float(loc["position"]["longitude"]))
            if km(pos, PLACES[place][5]) <= 2:  # else the position is a typo (a Hönggerberg address at the Polyterrasse)
                v["pos"] = [round(pos[0], 6), round(pos[1], 6)]
        except (KeyError, TypeError, ValueError):
            pass
        if e.get("sold_out"):
            v["sold"] = True
        visits.append(v)
        info = trucks.setdefault(v["t"], {"name": name})
        if what:
            info["what"] = what
        logo = ((e.get("logo") or {}).get("url") or {})
        if https(logo.get("europe") or logo.get("local")):
            info["logo"] = https(logo.get("europe") or logo.get("local"))
        info["tags"] = [t for t in VEG_TAGS if t in (vendor.get("tags") or [])]
        info["pay"] = [PAY[p] for p in vendor.get("payments") or [] if p in PAY]
    return visits, trucks


def fetch_html(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=30))


def keys(env=None):
    """CRAFTPLACES_DIPS="polyterrasse=<key>,hoenggerberg=<key>,irchel=<key>" → {point: key}"""
    raw = (os.environ if env is None else env).get("CRAFTPLACES_DIPS", "")
    out = {}
    for part in re.split(r"[\s,;]+", raw):
        if "=" in part:
            k, v = part.split("=", 1)
            if k.strip() in POINTS and re.fullmatch(r"[0-9a-fA-F]{16,128}", v.strip()):
                out[k.strip()] = v.strip()
    return out


def build(pages, apis, previous, today, now):
    """pages: {point: html or None (didn't answer)}; apis: {point: API answer or None (no key, or didn't answer)}
    → the file's content. Per point: the API's schedule, else the page's, else the previous file's."""
    visits, trucks, src = [], {}, {}
    for tid, info in (previous.get("trucks") or {}).items():  # keep what we know about a truck
        trucks[tid] = dict(info)
    for point in POINTS:
        page, api = pages.get(point), apis.get(point)
        pv, pt = parse(page, point) if page is not None else ([], {})
        for tid, info in pt.items():  # descriptions and photos: from the page
            trucks.setdefault(tid, {}).update(info)
        av, at = parse_api(api, point) if api is not None else ([], {})
        for tid, info in at.items():  # name, what it serves, logo, tags, payments: the API's, when it answered
            trucks.setdefault(tid, {}).update(info)
        if api is not None:
            visits += [{**v, "_src": point} for v in av]
            src[point] = "api"
        elif page is not None:
            visits += [{**v, "_src": point} for v in pv]
            src[point] = "page"
        else:
            visits += [v for v in previous.get("visits") or [] if v.get("_src", v.get("place")) == point]
            src[point] = "kept"
    # the same visit listed under two points: once
    seen, out = set(), []
    for v in sorted(visits, key=lambda v: (v["date"], v["from"], v["place"], v["t"])):
        k = (v["t"], v["date"], v["from"])
        if k in seen or v["date"] < today.isoformat() or v["t"] not in trucks:
            continue
        seen.add(k)
        out.append(v)
    used = {v["t"] for v in out}
    keep = (today - dt.timedelta(120)).isoformat()  # trucks not seen for 4 months drop out
    for v in out:
        trucks[v["t"]]["seen"] = max(trucks[v["t"]].get("seen", ""), v["date"])
    trucks = {k: t for k, t in trucks.items() if k in used or t.get("seen", "") >= keep}
    places = {pid: {"name": n, "uni": u, "campus": c, "building": b, "addr": a, "link": PAGE.format(slug=slug)}
              for pid, (n, u, c, b, a, _pos, slug) in PLACES.items()}
    return {"v": FORMAT, "generated": now.isoformat(), "src": src, "places": places, "trucks": trucks, "visits": out}


def main():
    now = dt.datetime.now(ZH)
    pages, apis, ks = {}, {}, keys()
    if not ks:
        print("food trucks: no CRAFTPLACES_DIPS keys, reading the schedule from the pages", file=sys.stderr)
    for point, slug in POINTS.items():
        try:
            pages[point] = fetch_html(PAGE.format(slug=slug))
        except Exception as e:  # one page failing keeps the rest
            print(f"food truck page {point}: {e}", file=sys.stderr)
            pages[point] = None
        if point in ks:
            try:
                a = fetch_json(API.format(key=ks[point]))
                apis[point] = a if isinstance(a, dict) and isinstance(a.get("result"), list) else None
                if apis[point] is None:
                    print(f"food truck API {point}: unexpected answer", file=sys.stderr)
            except Exception as e:  # never print the URL: the key is in it
                print(f"food truck API {point}: {type(e).__name__} {str(e).replace(ks[point], '…')}", file=sys.stderr)
                apis[point] = None
    if all(p is None for p in pages.values()) and all(a is None for a in apis.values()):
        sys.exit("no food truck source answered, keeping the previous file")
    try:
        previous = json.loads((DATA / "foodtrucks.json").read_text())
    except (OSError, ValueError):
        previous = {}
    out = build(pages, apis, previous, now.date(), now)
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = DATA / "foodtrucks.json.tmp"
    tmp.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(DATA / "foodtrucks.json")
    print(f"food trucks: {len(out['visits'])} visits of {len(out['trucks'])} trucks ({out['src']})")


if __name__ == "__main__":
    main()
