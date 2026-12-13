"""Record study-space occupancy and build the forecast (site/data/forecast.json). Run by fetch_live.sh every 10 minutes.

record: one line per run in site/data/.history/YYYY-MM-DD.jsonl, {"t": "HH:MM", "p": {id: pct}}, from the files
        fetch_live.sh just wrote (no extra request to ETH/UZH). The leading dot keeps it off the website (Caddyfile).
build:  for every space, weekday and half hour, a weighted average of past days, newest counting most:
        - once a space has MIN_SAME_WEEKDAY past Mondays, a Monday is predicted from Mondays only;
        - before that, from all past weekdays (or weekend days, for Sat/Sun);
        - each day weighs 0.5 ** (age in days / HALF_LIFE), so last week counts double the week before;
        - days in special_days.txt (holidays, breaks) are left out.
full:   when a place usually gets full (FULL % or more, as the site calls it) on each weekday, from the same days: the
        median time it first got full and the median time it had space again, if it got full on at least half of them.
Writes {"generated", "slot": 30, "spaces": {id: {"days": [Mon..Sun: [48 pct|null]], "basis": [Mon..Sun: "weekday"|"days"|null],
"n": [Mon..Sun: past days used], "full": [Mon..Sun: {"by": "HH:MM"|null, "until": "HH:MM"|null, "days": n full, "of": n} | null]}},
"today": {id: [48 pct|null]}} (today's measurements so far). Ids: ETH roomGlobalIdentifier, "uzh:" + title for UZH.
"by"/"until" are null when it got full on fewer than half the days; "until" also when it usually stays full until closing.
"""
import datetime as dt
import json
import sys
from collections import defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

ZH = ZoneInfo("Europe/Zurich")
DATA = Path(__file__).resolve().parent.parent / "site" / "data"
SPECIAL = Path(__file__).resolve().parent / "special_days.txt"
SLOT = 30  # minutes
WEEKS = 8  # older days weigh < 0.5 ** 8 anyway
HALF_LIFE = 7  # days
MIN_SAME_WEEKDAY = 3
STALE = dt.timedelta(minutes=15)
FULL = 90  # % from which the site calls a place full (FULL in app.js)
MIN_SAMPLES = 12  # a day with fewer counts for a place (2 hours) says nothing about when it gets full
MIN_FULL_DAYS = 3  # "usually full by" needs at least this many days


def special_days(text):
    """Dates from lines "2026-12-24 2027-01-03 Christmas" (a range) or "2027-05-06 Ascension"; # starts a comment."""
    out = set()
    for line in text.splitlines():
        parts = line.split("#")[0].split()
        if not parts:
            continue
        a = dt.date.fromisoformat(parts[0])
        try:
            b = dt.date.fromisoformat(parts[1])
        except (IndexError, ValueError):
            b = a
        out |= {a + dt.timedelta(d) for d in range((b - a).days + 1)}
    return out


def sample(now):
    """{id: pct} of the spaces with a fresh count."""
    p = {}
    try:
        for a in json.loads((DATA / "availability.json").read_text())["data"]:
            a = a["attributes"]
            ts = a.get("timestamp")
            if a.get("status") not in (None, "unknown") and a.get("occupancyPercentage") is not None and ts \
                    and now - dt.datetime.fromisoformat(ts) < STALE:
                p[a["roomGlobalIdentifier"]] = a["occupancyPercentage"]
    except (OSError, ValueError, KeyError) as e:
        print(f"ETH occupancy unreadable: {e}", file=sys.stderr)
    try:  # places ETH's feed leaves out (fetch_eth_extra.py), unless ETH has a count of its own
        extra = json.loads((DATA / "eth_extra.json").read_text())
        if now - dt.datetime.fromisoformat(extra["generated"]) < STALE:
            p.update({k: v["pct"] for k, v in extra["places"].items() if v.get("pct") is not None and k not in p})
    except (OSError, ValueError, KeyError) as e:
        print(f"extra ETH occupancy unreadable: {e}", file=sys.stderr)
    try:
        uzh = json.loads((DATA / "uzh_spaces.json").read_text())
        if now - dt.datetime.fromisoformat(uzh["generated"]) < STALE:
            p.update({"uzh:" + s["title"]: s["pct"] for s in uzh["spaces"] if s["pct"] is not None})
    except (OSError, ValueError, KeyError) as e:
        print(f"UZH occupancy unreadable: {e}", file=sys.stderr)
    return p


def record(now, history):
    p = sample(now)
    if p:
        history.mkdir(exist_ok=True)
        with (history / f"{now:%Y-%m-%d}.jsonl").open("a") as f:
            f.write(json.dumps({"t": f"{now:%H:%M}", "p": p}) + "\n")


def read_day(f):
    """{id: {slot: mean pct}} from one day's history file ({} if there is none)."""
    sums = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for line in f.read_text().splitlines() if f.exists() else []:
        try:
            r = json.loads(line)
            h, m = map(int, r["t"].split(":"))
        except ValueError:
            continue  # a line cut off by a crash
        for k, v in r["p"].items():
            s = sums[k][(h * 60 + m) // SLOT]
            s[0] += v
            s[1] += 1
    return {k: {slot: t / n for slot, (t, n) in slots.items()} for k, slots in sums.items()}


def full_times(f):
    """{id: (minute it first got full, minute it had space again after the last time it was full, counts)} from one
    day's history file. A lone count of FULL or more between lower ones is a blip, not full; "again" is None when it
    was still full at the last count. "first" is -1 when it was already full at the day's first count (recording
    started late, e.g. after an outage): a full day, but not when it got full."""
    seen = defaultdict(list)
    for line in f.read_text().splitlines() if f.exists() else []:
        try:
            r = json.loads(line)
            h, m = map(int, r["t"].split(":"))
        except ValueError:
            continue
        for k, v in r["p"].items():
            seen[k].append((h * 60 + m, v))
    out = {}
    for k, xs in seen.items():
        xs.sort()
        full = [i for i, (_, v) in enumerate(xs) if v >= FULL and (i + 1 == len(xs) or xs[i + 1][1] >= FULL)]
        if not full:
            out[k] = (None, None, len(xs))
            continue
        after = [t for t, v in xs[full[-1] + 1:] if v < FULL]
        out[k] = (xs[full[0]][0] if full[0] else -1, after[0] if after else None, len(xs))
    return out


def load_full(history, today, skip):
    """{(id, date): full_times entry} for the same days as load()."""
    out = {}
    for i in range(1, WEEKS * 7 + 1):
        day = today - dt.timedelta(i)
        if day not in skip:
            out.update({(k, day): v for k, v in full_times(history / f"{day}.jsonl").items() if v[2] >= MIN_SAMPLES})
    return out


def hhmm(minutes):
    """Minutes → "HH:MM", to 10 minutes."""
    m = int(minutes / 10 + 0.5) * 10  # half up (round() would make 16:05 → 16:00 but 9:35 → 9:40)
    return f"{m // 60:02d}:{m % 60:02d}"


def median(xs):
    xs = sorted(xs)
    return (xs[(len(xs) - 1) // 2] + xs[len(xs) // 2]) / 2


def usually_full(entries):
    """[(by, again, counts)] of the days to use → the "full" entry of one weekday, or None without days."""
    if not entries:
        return None
    full = [e for e in entries if e[0] is not None]
    res = {"by": None, "until": None, "days": len(full), "of": len(entries)}
    known = [e[0] for e in full if e[0] >= 0]
    if len(entries) >= MIN_FULL_DAYS and 2 * len(full) >= len(entries) and known:
        res["by"] = hhmm(median(known))
        back = [e[1] for e in full if e[1] is not None]
        if 2 * len(back) > len(full):  # mostly had space again before closing
            res["until"] = hhmm(median(back))
    return res


def load(history, today, skip):
    """{(id, date): {slot: mean pct}} for the last WEEKS weeks before today, special days left out."""
    out = {}
    for i in range(1, WEEKS * 7 + 1):  # not today: "usual" must not include the count it is compared with
        day = today - dt.timedelta(i)
        if day not in skip:
            out.update({(k, day): slots for k, slots in read_day(history / f"{day}.jsonl").items()})
    return out


def build(days, today, full=None):
    """days: {(id, date): {slot: pct}}, full: {(id, date): full_times entry} → the "spaces" part of forecast.json."""
    by_space = defaultdict(dict)
    for (k, day), slots in days.items():
        by_space[k][day] = slots
    full = full or {}
    out = {}
    for k, past in by_space.items():
        res = {"days": [], "basis": [], "n": [], "full": []}
        for wd in range(7):
            same = [d for d in past if d.weekday() == wd]
            if len(same) >= MIN_SAME_WEEKDAY:
                use, basis = same, "weekday"
            else:  # not enough Mondays yet: all recent weekdays (or weekend days)
                use, basis = [d for d in past if (d.weekday() >= 5) == (wd >= 5)], "days"
            vals = []
            for slot in range(24 * 60 // SLOT):
                pts = [(past[d][slot], 0.5 ** ((today - d).days / HALF_LIFE)) for d in use if slot in past[d]]
                vals.append(round(sum(v * w for v, w in pts) / sum(w for _, w in pts)) if pts else None)
            res["days"].append(vals)
            res["basis"].append(basis if use else None)
            res["n"].append(len(use))
            res["full"].append(usually_full([full[k, d] for d in use if (k, d) in full]))
        out[k] = res
    return out


def main():
    now = dt.datetime.now(ZH)
    history = DATA / ".history"
    record(now, history)
    skip = special_days(SPECIAL.read_text()) if SPECIAL.exists() else set()
    spaces = build(load(history, now.date(), skip), now.date(), load_full(history, now.date(), skip))
    today = {k: [round(v[i]) if i in v else None for i in range(24 * 60 // SLOT)]
             for k, v in read_day(history / f"{now.date()}.jsonl").items()}
    tmp = DATA / "forecast.json.tmp"
    tmp.write_text(json.dumps({"generated": now.isoformat(), "slot": SLOT, "spaces": spaces, "today": today},
                              separators=(",", ":")))
    tmp.replace(DATA / "forecast.json")


if __name__ == "__main__":
    main()
