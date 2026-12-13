"""python3 scripts/test_forecast.py: the occupancy forecast in scripts/forecast.py."""

import datetime as dt
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from forecast import build, full_times, load, load_full, read_day, special_days, usually_full  # noqa: E402

D = dt.date
assert special_days("2026-12-24 2026-12-26 Xmas\n# note\n2027-05-17  Whit Monday\n") == \
    {D(2026, 12, 24), D(2026, 12, 25), D(2026, 12, 26), D(2027, 5, 17)}

today = D(2026, 11, 13)  # a Friday
mon = [D(2026, 11, 9), D(2026, 11, 2), D(2026, 10, 26)]  # last three Mondays
slot = 20  # 10:00

# Too few Mondays: a Monday comes from all recent weekdays, last week weighing double the week before.
days = {("A", mon[0]): {slot: 80}, ("A", D(2026, 11, 3)): {slot: 20}, ("A", D(2026, 11, 7)): {slot: 99}}  # 7th: Sat
f = build(days, today)["A"]
assert f["basis"][0] == "days" and f["n"][0] == 2, f
w1, w2 = 0.5 ** (4 / 7), 0.5 ** (10 / 7)
assert f["days"][0][slot] == round((80 * w1 + 20 * w2) / (w1 + w2)), f["days"][0][slot]
assert f["days"][5][slot] == 99 and f["basis"][5] == "days"  # Saturday from weekend days only
assert f["days"][0][0] is None  # no data at midnight

# Three Mondays: Mondays only, the Tuesday no longer counts for Monday.
days = {**{("A", d): {slot: 50} for d in mon}, ("A", D(2026, 11, 10)): {slot: 0}}
f = build(days, today)["A"]
assert f["basis"][0] == "weekday" and f["days"][0][slot] == 50 and f["n"][0] == 3, f
assert f["basis"][1] == "days" and f["days"][1][slot] < 50  # Tuesday: still the weekday mix

# load: slots are averaged, special days and broken lines skipped.
with tempfile.TemporaryDirectory() as tmp:
    h = Path(tmp)
    (h / "2026-11-09.jsonl").write_text("\n".join(json.dumps(r) for r in [
        {"t": "10:00", "p": {"A": 40}}, {"t": "10:20", "p": {"A": 60, "B": 5}}]) + '\n{"t": "10:4')
    (h / "2026-11-10.jsonl").write_text(json.dumps({"t": "10:00", "p": {"A": 100}}) + "\n")
    got = load(h, today, {D(2026, 11, 10)})
    assert got == {("A", D(2026, 11, 9)): {slot: 50}, ("B", D(2026, 11, 9)): {slot: 5}}, got
    assert read_day(h / "2026-11-09.jsonl") == {"A": {slot: 50}, "B": {slot: 5}} and read_day(h / "none.jsonl") == {}

# When it usually gets full: first time it stayed full (a lone blip doesn't count), and when it had space again.
with tempfile.TemporaryDirectory() as d:
    f = Path(d) / "day.jsonl"
    rows = [("08:00", 40), ("08:10", 95), ("08:20", 60), ("09:30", 88), ("09:40", 91), ("09:50", 96), ("12:00", 100),
            ("15:50", 92), ("16:00", 85), ("16:10", 95), ("16:20", 70)]
    f.write_text("\n".join(json.dumps({"t": t, "p": {"A": v, "B": 50}}) for t, v in rows) + "\n")
    ft = full_times(f)
    assert ft["A"] == (9 * 60 + 40, 16 * 60, len(rows)), ft["A"]  # 16:10 alone is a blip
    assert ft["B"] == (None, None, len(rows))
    f.write_text(json.dumps({"t": "19:50", "p": {"A": 50}}) + "\n" + json.dumps({"t": "20:00", "p": {"A": 92}}) + "\n")
    assert full_times(f)["A"] == (20 * 60, None, 2)  # full at the last count: no "again"
    f.write_text(json.dumps({"t": "11:50", "p": {"A": 95}}) + "\n" + json.dumps({"t": "12:00", "p": {"A": 92}}) + "\n")
    assert full_times(f)["A"] == (-1, None, 2)  # full from the first count: a full day, time unknown
assert usually_full([]) is None
assert usually_full([(580, 960, 50), (600, 980, 50), (None, None, 50)]) == {"by": "09:50", "until": "16:10", "days": 2, "of": 3}
assert usually_full([(580, None, 50), (600, None, 50), (620, 900, 50)]) == {"by": "10:00", "until": None, "days": 3, "of": 3}
assert usually_full([(580, 960, 50), (None, None, 50), (None, None, 50)]) == {"by": None, "until": None, "days": 1, "of": 3}
assert usually_full([(580, 960, 50), (600, 960, 50)])["by"] is None  # 2 days: too few to say "usually"
assert usually_full([(-1, 960, 50), (600, 960, 50), (620, 980, 50)])["by"] == "10:10"  # time from the days that have one
f = build({("A", d): {slot: 95} for d in mon}, today, {("A", d): (575, 965, 50) for d in mon})["A"]["full"]
assert f[0] == {"by": "09:40", "until": "16:10", "days": 3, "of": 3}, f[0]  # 9:35 → 9:40, 16:05 → 16:10
assert f[1] == f[0] and f[5] is None  # too few Tuesdays: from the recent weekdays, like the forecast; none for Saturday

print("forecast ok")
