"""python3 scripts/test_health.py: the data health check (scripts/health.py)."""
import contextlib
import datetime as dt
import io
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
    write(avail=130, rooms=27 * 60)
    p = health.problems(now, d)
    assert p == ["ETH live occupancy is 2 h old", "Room bookings are 27 h old (they should update once a day)"], p
    # at night ETH being old is fine, room bookings still count
    night = now.replace(hour=22)
    assert not any(x.startswith("ETH") for x in health.problems(night, d))
    (d / "trends.json").unlink()
    assert "trends.json is missing or unreadable" in health.problems(now, d)

    # a run every 10 minutes, room bookings fetched only at 12:00: how many hours after that do alerts go out?
    def alerts(hours):
        (d / "health.json").unlink(missing_ok=True)
        out = []
        for m in range(0, hours * 60, 10):
            t = now + dt.timedelta(minutes=m)
            fresh = t.isoformat()
            (d / "availability.json").write_text(json.dumps({"data": [{"attributes": {"timestamp": fresh}}]}))
            for n in ("uzh_spaces.json", "forecast.json", "trends.json"):
                (d / n).write_text(json.dumps({"generated": fresh}))
            (d / ".history" / f"{t:%Y-%m-%d}.jsonl").write_text("")
            if m == 0:
                (d / "rooms.json").write_text(json.dumps({"generated": fresh}))
            with contextlib.redirect_stdout(io.StringIO()):
                if health.main(t, d):
                    out.append(m / 60)
        return out
    assert alerts(24) == [], "an alert although the room bookings are fetched every day"
    a = alerts(76)  # not fetched any more: one alert, then one a day, not one an hour
    assert len(a) == 3 and 26 < a[0] < 27 and all(24 < y - x < 25 for x, y in zip(a, a[1:])), a
print("health ok")
