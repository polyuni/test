"""Build site/data/trends.json for the Trends tab: how full each study space usually is, per weekday and hour,
separately for lecture weeks ("semester") and study/exam weeks ("lernphase"). Run by fetch_live.sh after forecast.py.

Reads the history forecast.py records (site/data/.history/YYYY-MM-DD.jsonl, one sample every 10 minutes) for up to
DAYS days back, and keeps a day only if
  - it is Monday to Friday,
  - it falls inside a period in periods.txt (days between periods, like the week before Christmas, don't count),
  - it is not in special_days.txt; a line with "pm" there (Sechseläuten, Knabenschiessen) drops only 12:00 onwards.
Each day first becomes one mean per hour, then every hour is the plain mean over the days that have it, so a day with
many samples counts no more than one with few.

Writes {"generated", "since": first day with history, "current": period of today or null,
"hours": [7..21], "days": {period: days counted}, "periods": [{"from", "to", "kind"}],
"spaces": {id: {period: {"v": [Mon..Fri: [pct|null per hour]], "n": [Mon..Fri: days]}}}}.
Ids as in forecast.json: ETH roomGlobalIdentifier, "uzh:" + title for UZH.
"""
import datetime as dt
import json
import sys
from collections import defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

ZH = ZoneInfo("Europe/Zurich")
HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "site" / "data"
HOURS = list(range(7, 22))  # 7:00 … 21:00
DAYS = 400  # a little over a year: last year's Lernphase still counts until this year's has data
KINDS = ("semester", "lernphase")
RECENT = 60  # days every history file is kept (forecast.py uses the last 8 weeks)


def periods(text):
    """[(from, to, kind)] from lines "2026-09-14 2026-12-18 semester  note"; # starts a comment."""
    out = []
    for line in text.splitlines():
        parts = line.split("#")[0].split()
        if len(parts) >= 3 and parts[2] in KINDS:
            out.append((dt.date.fromisoformat(parts[0]), dt.date.fromisoformat(parts[1]), parts[2]))
    return out


def special(text):
    """{date: "day" | "pm"} from special_days.txt: "2026-12-24 2027-01-03 note", "2027-05-17 note", "2027-04-19 pm note"."""
    out = {}
    for line in text.splitlines():
        parts = line.split("#")[0].split()
        if not parts:
            continue
        a = dt.date.fromisoformat(parts[0])
        rest = parts[1:]
        try:
            b = dt.date.fromisoformat(rest[0])
            rest = rest[1:]
        except (IndexError, ValueError):
            b = a
        what = "pm" if rest and rest[0].lower() == "pm" else "day"
        for i in range((b - a).days + 1):
            out[a + dt.timedelta(i)] = what
    return out


def kind_of(day, spans):
    return next((k for a, b, k in spans if a <= day <= b), None)


def hourly(f, until=24):
    """{id: {hour: mean pct}} from one day's history file, hours before `until` only."""
    sums = defaultdict(lambda: defaultdict(lambda: [0.0, 0]))
    for line in f.read_text().splitlines():
        try:
            r = json.loads(line)
            h = int(r["t"].split(":")[0])
        except (ValueError, KeyError):
            continue  # a line cut off by a crash
        if h >= until:
            continue
        for k, v in r["p"].items():
            s = sums[k][h]
            s[0] += v
            s[1] += 1
    return {k: {h: t / n for h, (t, n) in hs.items()} for k, hs in sums.items()}


def build(history, today, spans, skip):
    acc = defaultdict(lambda: defaultdict(lambda: [[[0.0, 0] for _ in HOURS] for _ in range(5)]))
    ndays = defaultdict(lambda: defaultdict(lambda: [0] * 5))
    counted = {k: 0 for k in KINDS}
    files = sorted(history.glob("*.jsonl")) if history.exists() else []
    since = None
    for f in files:
        try:
            day = dt.date.fromisoformat(f.stem)
        except ValueError:
            continue
        since = since or day
        kind = kind_of(day, spans)
        if (today - day).days > DAYS or day > today or day.weekday() >= 5 or not kind or skip.get(day) == "day":
            continue
        wd = day.weekday()
        hs = hourly(f, 12 if skip.get(day) == "pm" else 24)
        if hs:
            counted[kind] += 1
        for k, vals in hs.items():
            ndays[k][kind][wd] += 1
            for i, h in enumerate(HOURS):
                if h in vals:
                    c = acc[k][kind][wd][i]
                    c[0] += vals[h]
                    c[1] += 1
    spaces = {}
    for k, by_kind in acc.items():
        spaces[k] = {kind: {"v": [[round(t / n) if n else None for t, n in day] for day in grid], "n": ndays[k][kind]}
                     for kind, grid in by_kind.items()}
    return {"since": since and since.isoformat(), "days": counted, "spaces": spaces}


def trim(history, today, spans, skip):
    """Delete history files nobody reads any more, so the data branch stays small: after RECENT days only the
    weekdays inside a period (not special) are kept, for the Trends tab, and after DAYS days none. Returns the count."""
    gone = 0
    for f in sorted(history.glob("*.jsonl")) if history.exists() else []:
        try:
            day = dt.date.fromisoformat(f.stem)
        except ValueError:
            continue
        age = (today - day).days
        useful = day.weekday() < 5 and kind_of(day, spans) and skip.get(day) != "day"
        if age > DAYS or (age > RECENT and not useful):
            f.unlink()
            gone += 1
    return gone


def main():
    now = dt.datetime.now(ZH)
    spans = periods((HERE / "periods.txt").read_text())
    skip = special((HERE / "special_days.txt").read_text()) if (HERE / "special_days.txt").exists() else {}
    trim(DATA / ".history", now.date(), spans, skip)
    out = build(DATA / ".history", now.date(), spans, skip)
    out.update(generated=now.isoformat(), current=kind_of(now.date(), spans), hours=HOURS,
               periods=[{"from": a.isoformat(), "to": b.isoformat(), "kind": k} for a, b, k in spans])
    tmp = DATA / "trends.json.tmp"
    tmp.write_text(json.dumps(out, separators=(",", ":")))
    tmp.replace(DATA / "trends.json")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never break the live-data run
        print(f"trends failed: {e}", file=sys.stderr)
        raise
