"""The data a Next.js page (React server components) carries: the "flight" stream in its
self.__next_f.push([1, "..."]) scripts. Used by fetch_menus.py for food2050's UZH menu pages.

The stream is a series of records "id:JSON". A value in one can point at another: "$1a" is record 1a, and
"$25:props:outlet:menuItems:0:category" is a path inside record 25 (React's way of not repeating an object;
"props" is the 4th element of a component record ["$", type, key, props]).
"""
import json
import re

PUSH = re.compile(r"self\.__next_f\.push\((\[.*?\])\)</script>", re.S)
RECORD = re.compile(r"^([0-9a-f]+):(?=[\[{\"])", re.M)
REF = re.compile(r"\$([0-9a-f]+)((?::[^:]+)*)")


def flight(html):
    """The page's flight stream, its pushed strings joined."""
    out = []
    for m in PUSH.finditer(html):
        try:
            arr = json.loads(m.group(1))
        except ValueError:
            continue
        if len(arr) > 1 and isinstance(arr[1], str):
            out.append(arr[1])
    return "".join(out)


def records(html):
    """{id: JSON} of the stream's JSON records (text and module records are left out)."""
    f, recs = flight(html), {}
    starts = [(m.start(), m.group(1), m.end()) for m in RECORD.finditer(f)]
    for n, (_, rid, body) in enumerate(starts):
        end = starts[n + 1][0] if n + 1 < len(starts) else len(f)
        try:
            recs[rid] = json.loads(f[body:end].strip())
        except ValueError:
            pass
    return recs


def _walk(recs, rid, path, depth):
    cur = recs[rid]
    for seg in path:
        if isinstance(cur, str):
            cur = resolve(cur, recs, depth + 1)
        if isinstance(cur, list):
            cur = cur[3] if seg == "props" else cur[int(seg)]
        elif isinstance(cur, dict):
            cur = cur[seg]
        else:
            raise KeyError(seg)
    return cur


def resolve(v, recs, depth=0):
    """v with every reference replaced by what it points to (one that leads nowhere stays as it is)."""
    if depth > 60:
        return v
    if isinstance(v, str):
        m = REF.fullmatch(v)
        if m and m.group(1) in recs:
            try:
                target = _walk(recs, m.group(1), [s for s in m.group(2).split(":") if s], depth)
            except (KeyError, IndexError, ValueError):
                return v
            return resolve(target, recs, depth + 1)
        return v
    if isinstance(v, list):
        return [resolve(x, recs, depth + 1) for x in v]
    if isinstance(v, dict):
        return {k: resolve(x, recs, depth + 1) for k, x in v.items()}
    return v


def find(recs, key):
    """The prop `key` of the first component record that has it, references resolved; None without one."""
    for r in recs.values():
        if isinstance(r, list) and len(r) > 3 and isinstance(r[3], dict) and key in r[3]:
            return resolve(r[3][key], recs)
    return None
