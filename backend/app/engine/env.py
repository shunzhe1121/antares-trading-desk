"""The market environment the user's rule 4 reads, worked out from daily series (no database, no network).

Rule 4 (the user's own, set on the settings page): when ChiNext is below its 60-day average or the market's
margin balance keeps falling, holdings stay within the weak-market caps. The other readings are context shown
beside it and do not move the caps: stock-bond spread, CSI 300 trend, ChiNext / CSI 300, mood temperature,
whole-market valuation, margin crowding, the China-US 10-year gap and whole-market turnover rate.
"""

from __future__ import annotations

from bisect import bisect_right
from datetime import date

Series = dict[date, float]

SHOW_DAYS = 760  # about three years of trading days on the charts
PCT_DAYS = 1250  # the spread's percentile looks back about five years


def moving_average(s: Series, n: int) -> Series:
    days = sorted(s)
    out, run = {}, 0.0
    for i, d in enumerate(days):
        run += s[d]
        if i >= n:
            run -= s[days[i - n]]
        if i >= n - 1:
            out[d] = run / n
    return out


def percentile_of_last(values: list[float]) -> float | None:
    """Share of the values at or below the last one (0..1)."""
    if len(values) < 20:
        return None
    last = values[-1]
    return sum(v <= last for v in values) / len(values)


def _asof(s: Series, days: list[date], d: date) -> float | None:
    """The series' value on day d, or its last value before it (a yield not published on a trading day)."""
    i = bisect_right(days, d)
    return s[days[i - 1]] if i else None


def stock_bond_spread(pe: Series, y10: Series) -> Series:
    """CSI 300 earnings yield minus the 10-year yield, in percentage points: higher = shares cheaper against bonds."""
    ydays = sorted(y10)
    out = {}
    for d in sorted(pe):
        y = _asof(y10, ydays, d)
        if y is not None and pe[d] > 0:
            out[d] = 100 / pe[d] - y
    return out


def ratio_series(a: Series, b: Series) -> Series:
    """a / b per day of a, with b carried over days it has no value (float value is published a day late)."""
    bdays = sorted(b)
    out = {}
    for d in sorted(a):
        v = _asof(b, bdays, d)
        if v:
            out[d] = a[d] / v
    return out


def gap_series(a: Series, b: Series) -> Series:
    """a − b per day of a, with b carried over days it has no value."""
    bdays = sorted(b)
    return {d: a[d] - v for d in sorted(a) if (v := _asof(b, bdays, d)) is not None}


def change_over(s: Series, n: int) -> float | None:
    days = sorted(s)
    if len(days) <= n or not s[days[-1 - n]]:
        return None
    return s[days[-1]] / s[days[-1 - n]] - 1


def temperature(day: dict) -> float | None:
    """A 0-100 reading of one day's mood from what market_days keeps: share of risers, limit-ups against
    limit-downs, limit-ups that held, and the longest limit-up streak (7 boards counts as full)."""
    parts = []
    if day.get("up") is not None and day.get("down") is not None and day["up"] + day["down"]:
        parts.append(day["up"] / (day["up"] + day["down"]))
    if day.get("zt") is not None and day.get("dt") is not None and day["zt"] + day["dt"]:
        parts.append(day["zt"] / (day["zt"] + day["dt"]))
    if day.get("zt") is not None and day.get("zb") is not None and day["zt"] + day["zb"]:
        parts.append(day["zt"] / (day["zt"] + day["zb"]))
    if day.get("max_streak") is not None:
        parts.append(min(1.0, day["max_streak"] / 7))
    return round(100 * sum(parts) / len(parts), 1) if parts else None


def _tail(s: Series, n: int = SHOW_DAYS) -> list[list]:
    days = sorted(s)[-n:]
    return [[d.isoformat(), round(s[d], 4)] for d in days]


def environment(series: dict[str, Series], mood_days: list[dict], cfg: dict) -> dict:
    """Everything the environment card draws, and the caps the user's rule 4 gives today.

    series: keyed as market/sources.ENV_SERIES; mood_days: market_days rows
    as dicts (day, up, down, zt, dt, zb, max_streak, turnover); cfg: settings_payload.
    """
    cyb, hs = series.get("cyb", {}), series.get("hs300", {})
    cyb60, hs120 = moving_average(cyb, 60), moving_average(hs, 120)
    spread = stock_bond_spread(series.get("hs300_pe", {}), series.get("bond_cn10", {}))
    margin = series.get("margin", {})

    def above(s: Series, ma: Series) -> bool | None:
        d = max(ma) if ma else None
        return None if d is None or d not in s else s[d] > ma[d]

    cyb_up, hs_up = above(cyb, cyb60), above(hs, hs120)
    m5, m20 = change_over(margin, 5), change_over(margin, 20)
    margin_falling = None if m5 is None or m20 is None else (m5 < 0 and m20 < 0)

    ratio = {d: cyb[d] / hs[d] for d in cyb if d in hs and hs[d]}
    temps = {r["day"]: t for r in mood_days if (t := temperature(r)) is not None}
    turnover = {r["day"]: r["turnover"] for r in mood_days if r.get("turnover")}
    tdays = sorted(turnover)
    turn_ratio = None
    if len(tdays) >= 11:
        prior = [turnover[d] for d in tdays[-21:-1]]
        turn_ratio = turnover[tdays[-1]] / (sum(prior) / len(prior))

    conditions = [
        {"key": "cyb_below_ma60", "hit": cyb_up is False, "known": cyb_up is not None},
        {"key": "margin_falling", "hit": bool(margin_falling), "known": margin_falling is not None},
    ]
    weak = any(c["hit"] for c in conditions)
    strong = cyb_up is True and hs_up is True and m20 is not None and m20 > 0
    sp_vals = [spread[d] for d in sorted(spread)[-PCT_DAYS:]]
    all_pe = series.get("all_pe", {})
    crowd = series.get("margin_share", {})
    rate_gap = gap_series(series.get("bond_cn10", {}), series.get("bond_us10", {}))
    turn_rate = {d: v * 100 for d, v in ratio_series(series.get("all_amount", {}), series.get("float_mv", {})).items()}  # percent

    def pct_of(s: Series, n: int) -> float | None:
        return percentile_of_last([s[d] for d in sorted(s)[-n:]])

    last = lambda s: s[max(s)] if s else None  # noqa: E731

    return {
        "as_of": max(cyb).isoformat() if cyb else None,
        "tier": "weak" if weak else "strong" if strong else "neutral",
        "weak": weak,
        "conditions": conditions,
        "caps": {
            "single": cfg["cap_single_weak"] if weak else cfg["cap_single"],
            "total": cfg["cap_total_weak"] if weak else None,
        },
        "spread": {"now": last(spread), "percentile": percentile_of_last(sp_vals), "pe": last(series.get("hs300_pe", {})),
                   "y10": last(series.get("bond_cn10", {})), "series": _tail(spread)},
        "cyb": {"now": last(cyb), "ma": last(cyb60), "above": cyb_up, "series": _tail(cyb), "ma_series": _tail(cyb60)},
        "hs300": {"now": last(hs), "ma": last(hs120), "above": hs_up, "series": _tail(hs), "ma_series": _tail(hs120)},
        "relative": {"change20": change_over(ratio, 20), "series": _tail(ratio)},
        "margin": {"now": last(margin), "change5": m5, "change20": m20, "falling": margin_falling, "series": _tail(margin)},
        "temperature": {"now": last(temps), "series": _tail(temps)},
        "turnover": {"now": last(turnover), "ratio20": turn_ratio, "series": _tail(turnover)},
        "valuation": {"now": last(all_pe), "percentile": pct_of(all_pe, PCT_DAYS), "series": _tail(all_pe)},
        "crowding": {"now": last(crowd), "percentile": pct_of(crowd, 250), "series": _tail(crowd)},
        "rate_gap": {"now": last(rate_gap), "cn": last(series.get("bond_cn10", {})), "us": last(series.get("bond_us10", {})), "series": _tail(rate_gap)},
        "turnover_rate": {"now": last(turn_rate), "percentile": pct_of(turn_rate, PCT_DAYS), "series": _tail(turn_rate)},
    }
