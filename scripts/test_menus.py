"""python3 scripts/test_menus.py: the mensa menu reader in scripts/fetch_menus.py, on an answer shaped like ETH's."""
import datetime as dt

from fetch_menus import (apply_detail, eth_origin, by_group, carried_over, dish_key, due, mensas, nice_name, parse_eth, parse_uzh_detail,
                         parse_uzh_week, prices, update_history, uzh_hours, words)
import json
import rsc

MON = dt.date(2026, 12, 7)


def line(counter, name, desc="", price=(6.4, 9.6, 12.5), classes=(), img="https://idapps.ethz.ch/cookpit-pub-services/v1/images/123"):
    groups = ["Studierende", "Mitarbeitende", "Externe"]
    return {"name": counter, "meal": {
        "line-id": 1, "name": name, "description": desc, "price-unit-code": 1, "price-unit-desc": "Portion",
        "price-unit-desc-short": "Port.",
        "meal-price-array": [{"price": p, "customer-group-code": i, "customer-group-position": i + 1,
                              "customer-group-desc": groups[i], "customer-group-desc-short": groups[i][:4]}
                             for i, p in enumerate(price)],
        "meal-class-array": [{"code": 1, "position": 1, "desc-short": c[:4], "desc": c} for c in classes],
        "image-url": img}}


ROOT = {"weekly-rota-array": [
    {"weekly-rota-id": 1, "facility-id": 9, "valid-from": "2026-12-07", "valid-to": "2026-12-13", "day-of-week-array": [
        {"day-of-week-code": 2, "day-of-week-desc": "Dienstag", "day-of-week-desc-short": "Di", "opening-hour-array": [
            {"time-from": "11:00", "time-to": "14:00", "meal-time-array": [
                {"name": "Mittagessen", "time-from": "11:15", "time-to": "13:30", "line-array": [
                    line("STREET", "Chicken Tikka Masala", "Basmatireis  Raita"),
                    line("GARDEN", "Rösti mit Spiegelei", "Rahmspinat", (5.9, 9.1, 12.0), ["vegetarisch"]),
                    line("HOME", "Geschlossen", img=None),
                    line("GRILL", "Ausverkauft", "Dieses Gericht ist bereits ausverkauft", (0, 0, 0)),
                    line("Hot & Cold 100g", "Hot & Cold Buffet", "Salate", (2.2, 2.6, 3.1), ["vegetarisch"]),
                    {"name": "PIZZA"},  # no meal that day
                ]},
                {"name": "Abendessen", "time-from": "17:30", "time-to": "19:30", "line-array": [
                    line("GARDEN", "Linsen-Dal mit Naan", "", (6.9, 9.9, 13.0), ["vegan"], img=None)]},
            ]}]},
        {"day-of-week-code": 6, "day-of-week-desc": "Samstag", "day-of-week-desc-short": "Sa"},  # closed: no opening hours
    ]},
    {"weekly-rota-id": 2, "facility-id": 999, "valid-from": "2026-12-07", "valid-to": "2026-12-13",  # a mensa we don't list
     "day-of-week-array": [{"day-of-week-code": 1, "opening-hour-array": [{"meal-time-array": [
         {"name": "Mittag", "line-array": [line("X", "Something")]}]}]}]},
    {"weekly-rota-id": 3, "facility-id": 10, "valid-from": "2026-11-30", "valid-to": "2026-12-06",  # last week's rota
     "day-of-week-array": [{"day-of-week-code": 1, "opening-hour-array": [{"meal-time-array": [
         {"name": "Mittag", "line-array": [line("X", "Old dish")]}]}]}]},
]}

d = parse_eth(ROOT, MON)
assert [(x["m"], x["date"], x["meal"], x["line"], x["name"]) for x in d] == [
    ("eth:9:lunch", "2026-12-08", "lunch", "STREET", "Chicken Tikka Masala"),
    ("eth:9:lunch", "2026-12-08", "lunch", "GARDEN", "Rösti mit Spiegelei"),
    ("eth:9:lunch", "2026-12-08", "lunch", "Hot & Cold 100g", "Hot & Cold Buffet"),
    ("eth:9:dinner", "2026-12-08", "dinner", "GARDEN", "Linsen-Dal mit Naan"),
], d
assert d[0]["p"] == [6.4, 9.6, 12.5] and d[0]["veg"] == 0 and d[0]["desc"] == "Basmatireis Raita"
assert d[0]["img"] == "https://idapps.ethz.ch/cookpit-pub-services/v1/images/123?client-id=ethz-wcms"
assert d[1]["veg"] == 1 and d[3]["veg"] == 2 and d[3]["img"] is None
assert d[2]["per"] == "100 g" and d[0]["per"] is None
from fetch_menus import per_weight
assert per_weight({"name": "Warmes Buffet"}, "Globetrotter") == "100 g"
assert per_weight({"name": "Pizza", "price-unit-desc": "100 Gramm"}, "X") == "100 g"
assert per_weight({"name": "Pizza", "price-unit-desc": "Portion"}, "X") is None
assert parse_eth({}, MON) == [] and parse_eth({"weekly-rota-array": None}, MON) == []

# prices: by group name, unnamed groups fill gaps, one price only
assert prices([{"price": 12.5, "customer-group-desc": "Externe", "customer-group-position": 3},
               {"price": 6.4, "customer-group-desc": "Studierende", "customer-group-position": 1}]) == [6.4, None, 12.5]
assert prices([{"price": 7, "customer-group-desc": "Alle", "customer-group-position": 1}]) == [7, None, None]
assert prices(None) == [None, None, None]

# the same dish under another name
assert dish_key("Chicken Tikka Masala") == dish_key("Poulet Tikka Masala") == dish_key("Tikka Masala mit Huhn")
assert dish_key("Rösti mit Spiegelei") == dish_key("Roesti mit Spiegelei".replace("oe", "ö"))
assert dish_key("Älplermagronen") == dish_key("Alplermagrone") == "alplermagrone"
assert words("Penne all'arrabbiata, Tomaten") == ["penne", "arrabbiata", "tomate"]
assert dish_key("Rindsgeschnetzeltes") != dish_key("Chicken Tikka Masala")
assert dish_key("Kara Ninniku Ramen", 1) != dish_key("Kara Ninniku Ramen", 0)  # Planted vs Poulet: two dishes
assert dish_key("Hörnli vegan", 2) == dish_key("Hörnli vegan")  # "vegan" in the name already
assert "vegan" in d[3]["key"].split()

# history: past days only, no duplicates, old entries dropped
h = update_history({"old": [["2025-01-01", "eth:9:lunch", "Old"]]}, d, dt.date(2026, 12, 8))
assert h[d[0]["key"]] == [["2026-12-08", "eth:9:lunch", "Chicken Tikka Masala"]] and "old" not in h
h = update_history(h, d, dt.date(2026, 12, 8))
assert len(h[d[0]["key"]]) == 1
assert update_history({}, d, dt.date(2026, 12, 7)) == {}  # all in the future

# ETH allergens
root = {"weekly-rota-array": [{"facility-id": 9, "valid-from": "2026-12-07", "valid-to": "2026-12-13", "day-of-week-array": [
    {"day-of-week-code": 1, "opening-hour-array": [{"meal-time-array": [{"name": "Mittag", "line-array": [
        {"name": "STREET", "meal": {**line("STREET", "QINGZHENG YU")["meal"],
                                    "allergen-array": [{"code": 1, "desc": "Fisch"}, {"code": 2, "desc": " Soja "}]}}]}]}]}]}]}
e = parse_eth(root, MON)[0]
assert e["allerg"] == ["Fisch", "Soja"] and e["name"] == "Qingzheng Yu", e

# names in capitals → usual case; mixed case untouched
assert nice_name("TOFU RAGOUT MIT BBQ-SAUCE") == "Tofu Ragout mit BBQ-Sauce"
assert nice_name("PAD THAI") == "Pad Thai" and nice_name("Pad Thai mit Tofu") == "Pad Thai mit Tofu"
assert nice_name("  ") == "" and nice_name("HIT") == "Hit"
assert by_group([("Studierende", 6.1), ("Mitarbeitende", 9.0), ("Externe", 13.0)]) == [6.1, 9.0, 13.0]
assert by_group([("Externe", 13.0), ("Alle", 7.0)]) == [7.0, None, 13.0]


# UZH: a FOOD2050 page, React server component records with both kinds of reference, split over two pushes
def page(records):
    stream = "".join(f"{k}:{json.dumps(v, ensure_ascii=False, separators=(',', ':'))}\n" for k, v in records)
    half = len(stream) // 2
    return "".join(f"<script>self.__next_f.push({json.dumps([1, part])})</script>" for part in (stream[:half], stream[half:]))


cat = {"__typename": "OutletMenuChannel", "id": "c1", "name": "garden"}
items = [{"__typename": "OutletMenuItemDish", "category": "$5", "detailUrl": "https://x/items/a/2026-12-07",
          "served": {"name": "TOFU RAGOUT", "description": "Marroni,  Polenta", "isVegan": True, "isVegetarian": True,
                     "allergens": [{"externalId": "celery"}, {"externalId": "somethingNew"}],
                     "stats": {"legacyClimateImpact": {"rating": "LOW"}, "legacyHealthRating": {"isBalanced": True}}}},
         {"__typename": "OutletMenuItemDish", "category": "$25:props:outlet:menuChannel:calendar:week:daily:0:menuItems:0:category",
          "detailUrl": "https://x/items/b/2026-12-07", "served": {"name": "Geschlossen"}},
         {"__typename": "OutletMenuItemDish", "category": "$25:props:outlet:menuChannel:calendar:week:daily:0:menuItems:0:category",
          "detailUrl": "https://x/items/c/2026-12-07", "served": "$7"}]
week_html = page([("1", "$Sreact.fragment"), ("5", cat),
                  ("7", {"name": "POULET MEATBALLS", "description": "Curry", "isVegan": False, "isVegetarian": False}),
                  ("25", ["$", "$L38", None, {"outlet": {"__typename": "Outlet", "menuChannel": {"calendar": {"week": {"daily": [
                      {"from": {"dateLocal": "2026-12-07T00:00:00+01:00"}, "menuItems": items},
                      {"from": {"dateLocal": "2026-12-12T00:00:00+01:00"}, "menuItems": []}]}}}}}])])
o = rsc.find(rsc.records(week_html), "outlet")
w = parse_uzh_week(o, "uzh:mensa:lunch", "lunch")
assert [(d["name"], d["line"], d["veg"], d["date"]) for d in w] == [
    ("Tofu Ragout", "garden", 2, "2026-12-07"), ("Poulet Meatballs", "garden", 0, "2026-12-07")], w
assert w[0]["allerg"] == ["Sellerie"] and w[0]["climate"] == "low" and w[0]["bal"] is True  # unknown code left out
assert w[0]["desc"] == "Marroni, Polenta" and w[0]["_detail"] == "https://x/items/a/2026-12-07" and w[0]["p"] == [None] * 3
assert parse_uzh_week({}, "m", "lunch") == [] and rsc.find(rsc.records("<html></html>"), "outlet") is None

detail_html = page([("2b", ["$", "$L3c", None, {"menuItem": {
    "served": {"imageUrl": "https://storage.googleapis.com/dish-images-prod/a%2Fb", "ingredientList": "Marroni, Polenta, Tomate",
               "allergens": [{"externalId": "celery", "name": "Sellerie"}], "traceAllergens": [{"name": "Senf"}],
               "stats": {"servingWeight": {"amount": "670", "unit": "g"}, "energy": {"amountTotal": "568.86"},
                         "protein": {"amountTotal": "23.11"}, "fibers": {"amountTotal": "9.566"}}},
    "prices": [{"amount": "6.1", "priceCategory": {"name": "Studierende"}}, {"amount": "9", "priceCategory": {"name": "Mitarbeitende"}},
               {"amount": "13", "priceCategory": {"name": "Externe"}}, {"amount": "x", "priceCategory": {"name": "Gäste"}}]}}])])
det = parse_uzh_detail(rsc.find(rsc.records(detail_html), "menuItem"))
assert det["img"].endswith("a%2Fb") and det["p"] == [6.1, 9.0, 13.0] and det["trace"] == ["Senf"], det
assert det["nutri"] == {"g": 670, "kcal": 569, "protein": 23.1, "fibre": 9.6}, det["nutri"]
d = apply_detail(dict(w[0]), det)
assert d["img"] and d["p"] == [6.1, 9.0, 13.0] and d["ingr"] == "Marroni, Polenta, Tomate"
assert "ingr" not in apply_detail(dict(w[0]), {**det, "ingr": "marroni, polenta"})  # says no more than the description

# when a dish page is loaded again
now, today = dt.datetime(2026, 12, 9, 12, tzinfo=dt.timezone.utc), dt.date(2026, 12, 9)
ago = lambda h, img=True: {"t": (now - dt.timedelta(hours=h)).isoformat(), "d": {"img": "x" if img else None}}
assert due(None, "2026-12-01", today, now)  # never seen
assert not due(ago(99), "2026-12-08", today, now)  # an earlier day stays
assert due(ago(21), "2026-12-15", today, now) and not due(ago(5), "2026-12-15", today, now)
assert due(ago(5, img=False), "2026-12-10", today, now) and not due(ago(5, img=False), "2026-12-16", today, now)

# a source that didn't answer keeps last time's dishes of that week
prev = [{"m": "eth:9:lunch", "date": "2026-12-08"}, {"m": "uzh:mensa:lunch", "date": "2026-12-08"},
        {"m": "uzh:mensa:lunch", "date": "2026-12-15"}, {"m": "uzh:platte-14:lunch", "date": "2026-12-08"}]
assert carried_over(prev, [("uzh:mensa:lunch", dt.date(2026, 12, 7))]) == [prev[1]]
assert carried_over(prev, [("eth", dt.date(2026, 12, 7))]) == [prev[0]]

# Each day's serving times: ETH's from the menu service (per meal), UZH's from the lecture periods
hours = {}
parse_eth(ROOT, MON, hours)
assert hours == {"eth:9:lunch": {"2026-12-08": "11:15–13:30"}, "eth:9:dinner": {"2026-12-08": "17:30–19:30"}}, hours
day = lambda s: dt.date.fromisoformat(s)
assert uzh_hours("untere-mensa", "dinner", day("2026-12-15")) == "17:00–19:00"  # lecture period
assert uzh_hours("untere-mensa", "dinner", day("2027-01-11")) is None  # in between: no dinner
assert uzh_hours("untere-mensa", "lunch", day("2027-01-11")) == "11:00–14:30"
assert uzh_hours("obere-mensa", "lunch", day("2027-01-11")) is None  # closed in between
assert uzh_hours("untere-mensa", "lunch", day("2026-12-22")) is None  # Christmas break
assert uzh_hours("mensa", "lunch", day("2026-12-12")) is None  # Saturday
ms = mensas([MON], hours, {"eth:9:lunch": {"days": {"2026-12-07": "11:00–14:00", "2026-11-30": "x"}}}, day("2026-12-08"))
assert ms["eth:9:lunch"]["days"] == {"2026-12-07": "11:00–14:00", "2026-12-08": "11:15–13:30"}  # kept + new, this week only
assert ms["eth:9:lunch"]["hours"] == "11:15–13:30" and ms["eth:9:lunch"]["building"] == "MM"
assert "2026-12-12" not in ms["uzh:mensa:lunch"]["days"] and ms["uzh:obere-mensa:lunch"]["building"] == "MEN"

print("menus ok")

# the meat and fish declaration: ETH's meat types and fishing methods, UZH's dish page
assert eth_origin({"meat-type-array": [{"desc": "Schwein", "origin-array": [{"desc": "Schweiz"}]}, {"desc": "Huhn"}],
                   "fishing-method-array": [{"desc": "Zucht", "origin-array": [{"desc": "Vietnam"}]}]}) == "Schwein (Schweiz), Huhn, Fisch: Zucht (Vietnam)"
assert eth_origin({}) == ""
assert parse_uzh_detail({"served": {"originDeclaration": " Schwein CH "}})["orig"] == "Schwein CH"
assert apply_detail({"desc": "x"}, {"orig": "Schwein CH"})["orig"] == "Schwein CH"
print("origin ok")
