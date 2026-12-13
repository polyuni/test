"""Live occupancy that ETH's own study-space feed leaves out, to site/data/eth_extra.json. Run by fetch_live.sh.

- HCI G 5.1, Info-Zentrum Chemie Biologie Pharmazie: its website (infoz01.ethz.ch) shows a bar from
  iz-websrv01.ethz.ch:3000/api/visitors: visitors and places per floor (G, H, J), "overall"/"overall_max", a trend
  (1 up, -1 down, 0 stable) and library_is_closed. Counted from WiFi use and a counter at the door.
Writes {"generated": iso, "places": {roomGlobalIdentifier: {"pct", "occupancy", "max", "trend", "closed"}}}; the site
uses an entry only for a space that ETH's feed has no fresh count for.
"""
import datetime as dt
import json
import sys
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "site" / "data" / "eth_extra.json"
INFOZ = "https://iz-websrv01.ethz.ch:3000/api/visitors"


def infoz(d):
    """The Infozentrum's answer → our entry (the same sum its own page shows), or None."""
    now = d.get("overall") if d.get("overall") is not None else sum(d.get(k) or 0 for k in "GHJ")
    cap = d.get("overall_max") or sum(d.get(f"{k}_max") or 0 for k in "GHJ")
    if not cap:
        return None
    closed = bool(d.get("library_is_closed"))
    trend = {1: "increasing", -1: "decreasing"}.get(d.get("trend"), "stable")
    return {"pct": None if closed else max(0, min(100, round(100 * now / cap))), "occupancy": None if closed else now,
            "max": cap, "trend": trend, "closed": closed}


def main():
    places = {}
    try:
        req = urllib.request.Request(INFOZ, headers={"User-Agent": "eth-room-finder"})
        e = infoz(json.load(urllib.request.urlopen(req, timeout=15)))
        if e:
            places["HCIG5.1"] = e
    except Exception as ex:  # one extra place: never break the run
        print(f"Infozentrum: {ex}", file=sys.stderr)
    if not places:
        sys.exit("no extra places answered, keeping the previous file")
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps({"generated": dt.datetime.now().astimezone().isoformat(), "places": places}))
    tmp.replace(OUT)


if __name__ == "__main__":
    main()
