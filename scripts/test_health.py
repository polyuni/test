"""python3 scripts/test_health.py: the data health check (scripts/health.py)."""
import datetime as dt
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import health  # noqa: E402

ZH = health.ZH
now = dt.datetime(2026, 12, 14, 12, 0, tzinfo=ZH)  # a Monday at noon
with tempfile.TemporaryDirectory() as tmp:
    d = Path(tmp)
    iso = lambda m: (now - dt.timedelta(minutes=m)).isoformat()  # noqa: E731
    def write(avail=5, uzh=5, rooms=60, fc=5):
        (d / "availability.json").write_text(json.dumps({"data": [{"attributes": {"timestamp": iso(avail)}}]}))
        (d / "uzh_spaces.json").write_text(json.dumps({"generated": iso(uzh)}))
        (d / "rooms.json").write_text(json.dumps({"generated": iso(rooms)}))
        for n in ("forecast.json", "trends.json"):
            (d / n).write_text(json.dumps({"generated": iso(fc)}))
        (d / ".history").mkdir(exist_ok=True)
        (d / ".history" / "2026-12-14.jsonl").write_text("")
    write()
    assert health.problems(now, d) == []
    write(avail=130, rooms=25 * 60)
    p = health.problems(now, d)
    assert p == ["ETH live occupancy is 2 h old", "Room bookings are 25 h old (they should update every 8 h)"], p
    # at night ETH being old is fine, room bookings still count
    night = now.replace(hour=22)
    assert not any(x.startswith("ETH") for x in health.problems(night, d))
    (d / "trends.json").unlink()
    assert "trends.json is missing or unreadable" in health.problems(now, d)
print("health ok")
