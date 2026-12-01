"""Leak finder: behaviour metrics borrowed from poker trackers and behavioural finance.

- Trade stats per round (first buy to the sell that clears it): win rate, payoff ratio, expectancy, by holding-period bucket
- Disposition effect (Odean 1998): PGR - PLR. Positive = selling winners faster than losers
- Add-to-loser rate: share of buys made below the current average cost
- Tilt index: buy size after a losing day vs after a winning day
- Deposits after drawdown: money added within 30 days of a >10% drawdown
- Sold-too-early: price move N trading days after each sell
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date
from statistics import mean, median

from .ledger import Campaign, LedgerState

HOLD_BUCKETS = [(0, 5, "≤5天"), (6, 15, "6–15天"), (16, 40, "16–40天"), (41, 10_000, ">40天")]


def trade_stats(rounds: list[Campaign]) -> dict:
    """One trade = one closed round, the same unit as the archive: however many buys and sells it took,
    a round counts once, with its realized P&L against the most money it tied up."""
    trades = [
        {"code": c.code, "name": c.name or c.code, "closed": c.closed, "pnl": c.realized, "hold_days": (c.closed - c.opened).days,
         "ret": c.realized / c.peak_cost if c.peak_cost else 0.0}
        for c in rounds
        if c.closed
    ]

    def summarize(ts: list[dict]) -> dict:
        wins = [t["pnl"] for t in ts if t["pnl"] > 0]
        losses = [t["pnl"] for t in ts if t["pnl"] <= 0]
        n = len(ts)
        avg_w = mean(wins) if wins else 0.0
        avg_l = mean(losses) if losses else 0.0
        win_rate = len(wins) / n if n else 0.0
        return {
            "count": n,
            "win_rate": round(win_rate, 4),
            "avg_win": round(avg_w, 2),
            "avg_loss": round(avg_l, 2),
            "payoff_ratio": round(avg_w / abs(avg_l), 3) if avg_l else None,
            "expectancy": round(win_rate * avg_w + (1 - win_rate) * avg_l, 2) if n else 0.0,
            "total_pnl": round(sum(t["pnl"] for t in ts), 2),
            "median_win_ret": round(median([t["ret"] for t in ts if t["pnl"] > 0]), 4) if wins else None,
            "median_loss_ret": round(median([t["ret"] for t in ts if t["pnl"] <= 0]), 4) if losses else None,
        }

    by_bucket = []
    for lo, hi, label in HOLD_BUCKETS:
        sub = [t for t in trades if lo <= t["hold_days"] <= hi]
        by_bucket.append({"bucket": label, **summarize(sub)})
    worst = sorted(trades, key=lambda t: t["pnl"])[:5]
    return {
        "overall": summarize(trades),
        "by_hold_days": by_bucket,
        "worst": [
            {"code": t["code"], "name": t["name"], "closed": t["closed"].isoformat(), "pnl": round(t["pnl"], 2), "ret": round(t["ret"], 4)}
            for t in worst
        ],
    }


def disposition_effect(events: list[dict], close: "callable[[str, date], float | None]") -> dict:
    """Odean's PGR / PLR, counted on every day with at least one sell."""
    from .ledger import replay

    sold: dict[date, dict[str, dict]] = defaultdict(dict)
    for e in events:
        if e["kind"] == "SELL":
            sold[e["trade_date"]][e["code"] or f"N:{e['name']}"] = e
    # one replay, noting each holding's cost at the start of every sell day (not one replay per day)
    starts = replay(events, starts=set(sold)).day_start
    rg = pl = rl = pg = 0
    for day in sorted(sold):
        sold_today = sold[day]
        for code, avg_cost in starts.get(day, {}).items():
            if code in sold_today:
                if sold_today[code]["price"] >= avg_cost:
                    rg += 1
                else:
                    rl += 1
            else:
                p = close(code, day)
                if p is None:
                    continue
                if p >= avg_cost:
                    pg += 1
                else:
                    pl += 1
    pgr = rg / (rg + pg) if rg + pg else None
    plr = rl / (rl + pl) if rl + pl else None
    return {
        "pgr": round(pgr, 4) if pgr is not None else None,
        "plr": round(plr, 4) if plr is not None else None,
        "disposition": round(pgr - plr, 4) if pgr is not None and plr is not None else None,
        "sample": {"realized_gains": rg, "realized_losses": rl, "paper_gains": pg, "paper_losses": pl},
    }


def add_to_loser(state: LedgerState) -> dict:
    adds = [b for b in state.buys if b.held_qty_before > 0]
    losers = [b for b in adds if b.is_add_to_loser]
    return {
        "buys": len(state.buys),
        "adds": len(adds),
        "adds_below_cost": len(losers),
        "rate_of_all_buys": round(len(losers) / len(state.buys), 4) if state.buys else None,
        "recent": [
            {"day": b.day.isoformat(), "code": b.code, "price": b.price, "avg_cost": round(b.avg_cost_before, 3), "qty": b.qty}
            for b in losers[-10:]
        ],
    }


def tilt_index(events: list[dict], pnl_rows: list[dict]) -> dict:
    """Average buy amount on the day after a losing day vs after a winning day."""
    buys_by_day: dict[date, float] = defaultdict(float)
    for e in events:
        if e["kind"] == "BUY":
            buys_by_day[e["trade_date"]] += e["amount"] or e["qty"] * e["price"]
    after_loss, after_win = [], []
    for prev, cur in zip(pnl_rows, pnl_rows[1:]):
        if prev["pnl"] is None:
            continue
        (after_loss if prev["pnl"] < 0 else after_win).append(buys_by_day.get(cur["day"], 0.0))
    al = mean(after_loss) if after_loss else 0.0
    aw = mean(after_win) if after_win else 0.0
    return {"avg_buy_after_loss": round(al, 2), "avg_buy_after_win": round(aw, 2), "ratio": round(al / aw, 3) if aw else None}


def deposits_after_drawdown(pnl_rows: list[dict], tiers: list[dict]) -> dict:
    """Deposits made while the account was in a drawdown tier (engine/risk.drawdown_tiers) at the previous
    close: the cooling-off and reduce-only periods, when the user's own rule is to put no money in."""
    state_at = {t["day"]: t for t in tiers}
    flagged, prev = [], None
    for r in pnl_rows:
        t = state_at.get(prev) if prev else None
        if r["transfer"] > 0 and t and t["state"] != "normal":
            flagged.append({"day": r["day"].isoformat(), "amount": round(r["transfer"], 2), "drawdown": t["drawdown"], "state": t["state"]})
        prev = r["day"]
    return {"count": len(flagged), "items": flagged}


def sold_too_early(events: list[dict], trading_days: list[date], close, horizon: int = 5) -> dict:
    idx = {d: i for i, d in enumerate(trading_days)}
    moves = []
    for e in events:
        if e["kind"] != "SELL" or e["trade_date"] not in idx:
            continue
        j = idx[e["trade_date"]] + horizon
        if j >= len(trading_days):
            continue
        code = e["code"] or f"N:{e['name']}"
        p_later = close(code, trading_days[j])
        if p_later and e["price"]:
            moves.append(p_later / e["price"] - 1)
    return {
        "horizon_days": horizon,
        "sells": len(moves),
        "median_move_after_sell": round(median(moves), 4) if moves else None,
        "share_rose_more_than_5pct": round(sum(m > 0.05 for m in moves) / len(moves), 4) if moves else None,
    }
