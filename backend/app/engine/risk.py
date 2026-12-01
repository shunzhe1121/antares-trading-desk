"""The user's own risk rules, worked out from the account: drawdown tiers and position size.

Drawdown is measured on a unit NAV (time-weighted), not on net assets: money paid in during a drawdown
would otherwise "fill" it, which is the very habit the cooling-off rule is there to stop.
"""

from __future__ import annotations

from datetime import date


def unit_nav(rows: list[dict], net_now: float) -> list[tuple[date, float]]:
    """A unit NAV per day from the daily P&L rows (engine/ledger.daily_pnl) and today's net assets.

    Each day's opening capital is rolled back from today's: opening = closing − P&L − money moved in.
    Days whose opening capital comes out at zero or below (before the account held anything) are flat.
    """
    caps: list[tuple[date, float, float]] = []
    end = net_now
    for r in reversed(rows):
        pnl = r.get("pnl") or 0.0
        start = end - pnl - (r.get("transfer") or 0.0)
        caps.append((r["day"], start, pnl))
        end = start
    nav, u = [], 1.0
    for day, start, pnl in reversed(caps):
        if start > 0:
            u *= 1 + pnl / start
        nav.append((day, u))
    return nav


def drawdown_tiers(nav: list[tuple[date, float]], cool_at: float, stop_at: float, cool_days: int) -> list[dict]:
    """The account's drawdown tier at each day's close, against its own rules:

    - cooling: from the day the drawdown first reaches `cool_at`, for `cool_days` trading days;
    - reduce_only: once it reaches `stop_at`, until it has come back above `cool_at`.
    """
    out = []
    peak, peak_day = -1.0, None
    prev_dd, cool_from, reduce = 0.0, None, False
    for i, (day, u) in enumerate(nav):
        if u > peak:
            peak, peak_day = u, day
        dd = u / peak - 1
        if dd <= -stop_at:
            reduce = True
        elif reduce and dd > -cool_at:
            reduce = False
        if dd <= -cool_at < prev_dd:
            cool_from = i
        prev_dd = dd
        since = i - cool_from if cool_from is not None else None
        cooling = since is not None and since < cool_days
        state = "reduce_only" if reduce else "cooling" if cooling else "normal"
        out.append({"day": day, "state": state, "drawdown": round(dd, 4), "peak_day": peak_day, "days_left": cool_days - since if cooling else 0})
    return out


def today_tier(tiers: list[dict]) -> dict:
    """The last tier of drawdown_tiers, with the single-trade risk multiplier it implies: half outside normal."""
    if not tiers:
        return {"state": "normal", "drawdown": 0.0, "peak_day": None, "days_left": 0, "prev_state": "normal", "risk_mult": 1.0}
    t = tiers[-1]
    prev = tiers[-2]["state"] if len(tiers) > 1 else "normal"
    return {**t, "day": t["day"].isoformat(), "peak_day": t["peak_day"].isoformat(), "prev_state": prev,
            "risk_mult": 0.5 if t["state"] != "normal" else 1.0}


def position_size(net: float, risk_pct: float, risk_mult: float, buy: float, stop: float, single_cap: float | None = None, lot: int = 100) -> dict:
    """Shares to buy so that a stop-out loses at most net × risk_pct × risk_mult, in whole lots,
    and no more than `single_cap` of net assets in one stock."""
    budget = max(0.0, net * risk_pct * risk_mult)
    per_share = buy - stop
    if per_share <= 0 or buy <= 0:
        return {"budget": round(budget, 2), "shares": 0, "cost": 0.0, "share_of_net": 0.0, "capped": False}
    shares = int(budget / per_share // lot * lot)
    capped = False
    if single_cap and net > 0:
        cap_shares = int(net * single_cap / buy // lot * lot)
        if shares > cap_shares:
            shares, capped = cap_shares, True
    cost = shares * buy
    return {"budget": round(budget, 2), "shares": shares, "cost": round(cost, 2), "share_of_net": round(cost / net, 4) if net > 0 else 0.0, "capped": capped}
