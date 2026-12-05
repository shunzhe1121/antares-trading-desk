"""Market intel from fast news, worked out without a database or network: how often each share and board is
mentioned (the "heat") and which items match a user's own keywords. Facts and counts only: nothing here
ranks anything as worth buying."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta


def mention_heat(items: list[dict], now: datetime, field: str, days: int, top: int = 20) -> list[dict]:
    """Codes in `field` (stocks or boards) by how many items mentioned them in the last `days` days, with
    the count per day (oldest first) so a trend shows, and the change against the days before."""
    since = now - timedelta(days=days)
    before = since - timedelta(days=days)
    span = max(days, 7)  # days of the per-day trend
    cur, prev = Counter(), Counter()
    per_day: dict[str, Counter] = {}
    for it in items:
        at, codes = it["at"], set(it[field])
        if at >= since:
            cur.update(codes)
        elif at >= before:
            prev.update(codes)
        age = (now.date() - at.date()).days
        if 0 <= age < span:
            for c in codes:
                per_day.setdefault(c, Counter())[age] += 1
    out = []
    for code, n in cur.most_common(top):
        out.append({"code": code, "count": n, "previous": prev.get(code, 0),
                    "daily": [per_day[code].get(k, 0) for k in range(span - 1, -1, -1)]})
    return out


def matches(item: dict, keyword: str) -> bool:
    """A keyword matches when it appears in the title or body, ignoring case and spaces around it."""
    k = keyword.strip().lower()
    return bool(k) and (k in item["title"].lower() or k in item["body"].lower())
