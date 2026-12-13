# python3 scripts/test_uzh.py: the two UZH parsers, on strings copied from the real pages.
import datetime as dt
from fetch_uzh_live import parse, zb_parse, zb_open
from fetch_eth_extra import infoz
from scrape_rooms import uzh_room

assert parse("text: { value: 'ca. 50% frei von 120', className") == (50, 120, False)
assert parse("value: '&gt; 95% frei von 40'") == (5, 40, False)
assert parse("value: 'geschlossen'") == (None, None, True)
assert parse("<html>changed</html>") == (None, None, False)

assert uzh_room("KOL-F-101 (209 Plätze) **") == ("KOL", "F", "101", 209)
assert uzh_room("BIN-1-D.25 (24 Plätze)") == ("BIN", "1", "D.25", 24)
assert uzh_room("Y10-G-03/04 EV (50 Plätze)") == ("Y10", "G", "03/04", 50)
assert uzh_room("RAI-F-041 Apérofläche (78 Plätze)") is None
assert uzh_room("Y14-F-41 Labor-Praktikumsraum (92 Plätze)") is None
assert uzh_room("Lichthof Nord (450 Personen)") is None
assert uzh_room("Y-Lichthof (800 Personen)") is None
assert uzh_room("Y22-F-62/68/70 (120 Plätze)", {("Y22", "F", "62")}) is None  # merged booking of single rooms
# Zentralbibliothek: the value its home page starts with; hidden when the ZB switches the bar off
assert zb_parse("""<script type="module" id="current-visitors-display">
    zbPeopleMeterDisplay.set('42', 'de'); // set initial value""") == 42
assert zb_parse("""<div class="zb-personcount-view hide homepage-page-layout"> zbPeopleMeterDisplay.set('42', 'de')""") is None
assert zb_parse("<html>changed</html>") is None
fri, sun = dt.datetime(2026, 12, 11, 21, 30), dt.datetime(2026, 12, 13, 19, 5)
assert zb_open(fri) and not zb_open(fri.replace(hour=22, minute=0)) and not zb_open(sun) and zb_open(sun.replace(hour=9))

# Infozentrum HCI G 5.1 (iz-websrv01.ethz.ch:3000/api/visitors), the sum its own page shows
assert infoz({"overall": 92, "overall_max": 153, "trend": 1}) == {"pct": 60, "occupancy": 92, "max": 153, "trend": "increasing", "closed": False}
assert infoz({"G": 10, "H": 20, "J": 30, "G_max": 50, "H_max": 50, "J_max": 50, "trend": -1})["pct"] == 40
assert infoz({"overall": 3, "overall_max": 153, "library_is_closed": True})["pct"] is None
assert infoz({"overall": 3}) is None
print("uzh ok")
