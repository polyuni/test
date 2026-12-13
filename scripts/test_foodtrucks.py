"""python3 scripts/test_foodtrucks.py: the food truck reader in scripts/fetch_foodtrucks.py, on a page shaped like
foodtrucks-schweiz.ch's location pages."""
import datetime as dt

from fetch_foodtrucks import build, keys, parse, parse_api

ZH = dt.timezone(dt.timedelta(hours=1))
NOW = dt.datetime(2026, 12, 14, 12, 0, tzinfo=ZH)


def visit(day, time, name, what, where, logo="http://www.food-trucks-deutschland.de/media/entry/logo/a.jpg"):
    return f"""<div class="foodtruckLogo" style="background-color:#fff"><img src="{logo}"></div>
<div class="foodtruckInfo">
<span class="date"><strong>{day} {time} Uhr</strong></span><span class="truck"><strong>{name}</strong>, {what}</span><span class="location">{where}</span>
</div>
<div class="clearfix"></div>
"""


def page(*visits, known=""):
    return f"""<div id="article"><div class="tourData"><h2>Aktuelle Tourdaten</h2><div class="wrapper">
{''.join(visits)}<div class="clearfix"></div>
</div></div>
<p>Über Mittag …</p>
<div class="truckList"><h2>Diese Foodtrucks findet ihr häufiger</h2><div class="wrapper">
{known}</div></div>"""


KNOWN = """<div class="foodtruckLogo" style="background-color:#fff"><img src="http://www.food-trucks-deutschland.de/media/unit/logo/c.png" alt="Logo Chegrill"></div>
<div class="foodtruckInfo">
<h3>Chegrill</h3>
<p>Auf unserem Holzkohlengrill bereiten wir diverse Gerichte frisch zu. Hasta el asado siempre!</p>
<div class="foodtruckImages">
<div class="imgLiquid imgLiquidFill"><img src="http://www.food-trucks-deutschland.de/media/entry/impression/1.jpg"></div>
<div class="imgLiquid imgLiquidFill"><img src="https://s3.eu-central-1.amazonaws.com/x/2.jpg"></div>
<div class="clearfix"></div>
</div>
</div>
<div class="clearfix"></div>
"""

POLY = page(
    visit("Montag", "11:00 bis 15:00", "ElTaconDeOro", "Tacos Al Pastor, Burritos, Quesadillas,", "14.12.2026 - Wolfgang-Pauli-Strasse 14, 8049 Zürich"),
    visit("Freitag", "11:00 bis 14:30", "Willis lieblingsessen", "Poke Bowls + wechselndes Menü", "18.12.2026 - Leonhardstrasse 34, 8001 Zürich"),
)
HONGG = page(visit("Montag", "11:00 bis 15:00", "ElTaconDeOro", "Tacos Al Pastor", "14.12.2026 - Wolfgang-Pauli-Strasse 14, 8049 Zürich"))
IRCHEL = page(
    visit("Freitag", "11:30 bis 14:00", "Chegrill", "Steak-Sandwich, Che-Burger, Vegi Burger", "18.12.2026 - Magistrale Eingang zum Y14 , 8057 Zürich"),
    visit("Dienstag", "11:00 bis 13:30", "Braten &amp; Brot", "Braten Brot ( Bra-Bro) ,Hot Dog", "15.12.2026 - Winterthurerstrasse , 8057 Zürich"),
    known=KNOWN)


def test_parse():
    visits, trucks = parse(IRCHEL, "irchel")
    assert visits[0] == {"t": "chegrill", "place": "irchel", "date": "2026-12-18", "from": "11:30", "to": "14:00",
                         "where": "Magistrale Eingang zum Y14, 8057 Zürich"}, visits[0]
    assert visits[1]["t"] == "braten-brot" and visits[1]["where"] == "Winterthurerstrasse, 8057 Zürich"
    assert trucks["braten-brot"]["name"] == "Braten & Brot"
    assert trucks["braten-brot"]["what"] == "Braten Brot (Bra-Bro), Hot Dog"
    c = trucks["chegrill"]
    assert c["what"] == "Steak-Sandwich, Che-Burger, Vegi Burger"
    assert c["about"].startswith("Auf unserem Holzkohlengrill")
    assert c["logo"].startswith("https://www.food-trucks-deutschland.de/"), c["logo"]  # https, not mixed content
    assert c["photos"] == ["https://www.food-trucks-deutschland.de/media/entry/impression/1.jpg",
                           "https://s3.eu-central-1.amazonaws.com/x/2.jpg"]
    _, t2 = parse(POLY, "polyterrasse")
    assert t2["eltacondeoro"]["what"] == "Tacos Al Pastor, Burritos, Quesadillas"  # no trailing comma


def api_entry(name, short, offer, start, end, addr, pos, desc="", skip=False, tags=(), pay=("pay_cash",), spot="ETH"):
    return {"name": spot, "description": desc, "skip": skip, "sold_out": False,
            "date": {"start": {"date": start}, "end": {"date": end}},
            "vendor": {"slug": short.lower(), "name": {"short": short, "long": name}, "offer": offer,
                       "tags": list(tags), "payments": list(pay)},
            "location": {"address": {"formated": addr}, "position": {"latitude": str(pos[0]), "longitude": str(pos[1])}},
            "logo": {"url": {"europe": "https://s3.eu-central-1.amazonaws.com/x/logo.png"}}}


API_POLY = {"result": [
    api_entry("Willis lieblingsessen", "Willis foodtruck", "Poke Bowls + wechselndes Menü", "2026-12-18T11:00:00+01:00",
              "2026-12-18T14:30:00+01:00", "Leonhardstrasse 34, 8001 Zürich", (47.37612, 8.54661), "direkt auf der terasse",
              tags=("asian", "vegan", "vegetarian"), pay=("pay_cash", "pay_twint")),
    # a Hönggerberg address with a Polyterrasse position: the address wins, the position is dropped
    api_entry("ElTaconDeOro", "ElTaconDeOro", "Tacos Al Pastor,", "2026-12-14T11:00:00+01:00", "2026-12-14T15:00:00+01:00",
              "Wolfgang-Pauli-Strasse 14, 8049 Zürich", (47.37665, 8.54646), "Im Innenhof"),
    api_entry("Rhystorante Food Truck", "Rhystorante", "Ox Beef Burger", "2026-12-16T11:30:00+01:00", "2026-12-16T13:30:00+01:00",
              "Zähringerplatz 6, 8001 Zürich", (47.37387, 8.54506), "Zähringerplatz 6"),
    api_entry("Äss-Bar", "Äss-Bar", "Bäckereiprodukte", "2026-12-16T09:30:00+01:00", "2026-12-16T15:00:00+01:00",
              "Rämistrasse , 8092 Zürich", (47.37324, 8.55021)),
    api_entry("LoStivale", "LoStivale", "Pizza", "2026-12-17T11:00:00+01:00", "2026-12-17T13:15:00+01:00",
              "Leonhardstrasse 34, 8001 Zürich", (47.3761, 8.5466), skip=True),  # cancelled
]}


def test_api():
    vs, ts = parse_api(API_POLY, "polyterrasse")
    by = {v["t"]: v for v in vs}
    assert "lostivale" not in by  # cancelled
    w = by["willis-lieblingsessen"]
    assert w == {"t": "willis-lieblingsessen", "place": "polyterrasse", "date": "2026-12-18", "from": "11:00", "to": "14:30",
                 "where": "Leonhardstrasse 34, 8001 Zürich", "note": "direkt auf der terasse", "pos": [47.37612, 8.54661]}, w
    assert ts["willis-lieblingsessen"]["name"] == "Willis lieblingsessen"  # the long name, as the pages use
    assert ts["willis-lieblingsessen"]["tags"] == ["vegan", "vegetarian"]
    assert ts["willis-lieblingsessen"]["pay"] == ["cash", "TWINT"]
    t = by["eltacondeoro"]
    assert t["place"] == "hoenggerberg" and "pos" not in t and t["note"] == "Im Innenhof", t
    assert ts["eltacondeoro"]["what"] == "Tacos Al Pastor"
    assert by["rhystorante-food-truck"]["place"] == "zb" and "note" not in by["rhystorante-food-truck"]  # the note repeated the address
    assert by["ass-bar"]["place"] == "eth-zentrum" and by["ass-bar"]["where"] == "Rämistrasse, 8092 Zürich"


def test_keys():
    k = "0123456789abcdef" * 4  # made up: the real keys live in the CRAFTPLACES_DIPS secret only
    assert keys({"CRAFTPLACES_DIPS": f"polyterrasse={k}, irchel={k}\nbogus=1 hoenggerberg=not-hex"}) == {"polyterrasse": k, "irchel": k}
    assert keys({}) == {}


def test_build():
    out = build({"polyterrasse": POLY, "hoenggerberg": HONGG, "irchel": IRCHEL}, {}, {}, NOW.date(), NOW)
    vs = out["visits"]
    # the Hönggerberg visit the Polyterrasse page lists too: once, on the Hönggerberg
    taco = [v for v in vs if v["t"] == "eltacondeoro"]
    assert len(taco) == 1 and taco[0]["place"] == "hoenggerberg", taco
    assert [v["date"] for v in vs] == sorted(v["date"] for v in vs)
    assert out["places"]["irchel"]["uni"] == "uzh" and out["places"]["polyterrasse"]["campus"] == "Zentrum"
    assert set(out["trucks"]) == {"eltacondeoro", "willis-lieblingsessen", "chegrill", "braten-brot"}

    # Irchel doesn't answer next time: its visits stay; past days drop out
    later = dt.datetime(2026, 12, 16, 9, 0, tzinfo=ZH)
    again = build({"polyterrasse": POLY, "hoenggerberg": HONGG, "irchel": None}, {}, out, later.date(), later)
    assert {v["t"] for v in again["visits"]} == {"willis-lieblingsessen", "chegrill"}, again["visits"]
    assert again["trucks"]["chegrill"]["about"]  # what we knew about the truck stays
    assert again["src"] == {"polyterrasse": "page", "hoenggerberg": "page", "irchel": "kept"}

    # with the API: its schedule for that point (and the page's photos), the page's for the others
    both = build({"polyterrasse": POLY, "hoenggerberg": HONGG, "irchel": IRCHEL}, {"polyterrasse": API_POLY}, {}, NOW.date(), NOW)
    assert both["src"]["polyterrasse"] == "api"
    ts = {v["t"] for v in both["visits"]}
    assert {"rhystorante-food-truck", "ass-bar", "chegrill"} <= ts and "lostivale" not in ts, ts
    assert sum(v["t"] == "eltacondeoro" for v in both["visits"]) == 1  # listed by the API and the Hönggerberg page
    assert both["trucks"]["chegrill"]["photos"]  # from the Irchel page


if __name__ == "__main__":
    test_parse()
    test_api()
    test_keys()
    test_build()
    print("food truck tests passed")
