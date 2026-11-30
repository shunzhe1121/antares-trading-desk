"""Market mood from raw market-wide data: pure functions, no I/O."""
from __future__ import annotations

from collections import Counter
from datetime import date


def limit_summary(zt: list[dict], dt: list[dict], zb: list[dict]) -> dict:
    """Limit-up / limit-down counts, how many limit-ups held, the streak ladder and where limit-ups cluster."""
    n_zt, n_dt, n_zb = len(zt), len(dt), len(zb)
    streaks = Counter(r.get("streak") or 1 for r in zt)
    ladder = []
    for k in sorted(streaks, reverse=True):  # down to the first board, which lists its names like the rest
        names = [r for r in zt if (r.get("streak") or 1) == k]
        ladder.append({"streak": k, "count": streaks[k], "stocks": [{"code": r["code"], "name": r["name"], "industry": r.get("industry", "")} for r in names[:12]]})
    industries = Counter(r.get("industry") for r in zt if r.get("industry"))
    return {
        "zt": n_zt,
        "dt": n_dt,
        "zb": n_zb,
        # of everything that touched limit up today, the share that was still sealed at the close
        "seal_rate": round(n_zt / (n_zt + n_zb), 4) if n_zt + n_zb else None,
        "max_streak": max(streaks) if streaks else 0,
        "first_board": streaks.get(1, 0),
        "ladder": ladder,
        "hot_industries": [{"name": k, "count": v} for k, v in industries.most_common(6)],
    }


DIST_KEYS = list(range(-11, 12))


def dist_label(k: int) -> str:
    if k == 11:
        return "涨停"
    if k == -11:
        return "跌停"
    if k == 0:
        return "平"
    if k == 10:
        return ">9%"
    if k == -10:
        return "<-9%"
    return f"{k}%"


def distribution(raw: dict[int, int]) -> list[dict]:
    """The site's buckets in order from limit down to limit up, with readable labels."""
    if not raw:
        return []
    return [{"key": k, "label": dist_label(k), "count": int(raw.get(k, 0))} for k in DIST_KEYS]


def rotation(rows: list[tuple[date, str, float]], days: int, lead: int = 5) -> dict:
    """Board x day matrix of daily changes for the last `days` trading days, boards ordered by their
    total change over the last `lead` days (strongest first)."""
    all_days = sorted({d for d, _, _ in rows})[-days:]
    if not all_days:
        return {"days": [], "boards": []}
    keep = set(all_days)
    by_board: dict[str, dict[date, float]] = {}
    for d, name, pct in rows:
        if d in keep:
            by_board.setdefault(name, {})[d] = pct
    recent = all_days[-lead:]
    boards = []
    for name, vals in by_board.items():
        cum = 1.0
        for d in recent:
            cum *= 1 + vals.get(d, 0.0)
        boards.append({"name": name, "pcts": [vals.get(d) for d in all_days], "recent": round(cum - 1, 4)})
    boards.sort(key=lambda b: b["recent"], reverse=True)
    return {"days": [d.isoformat() for d in all_days], "boards": boards}
