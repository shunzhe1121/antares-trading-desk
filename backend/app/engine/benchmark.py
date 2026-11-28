"""Your P&L against the index, on the same money.

Both lines are cumulative P&L in yuan over the period, starting at 0:
- actual:    your real day-by-day P&L (deposits and withdrawals are not P&L)
- benchmark: every day, the previous close's market value of your holdings, had it sat in the benchmark
             ETF instead: sum of MV[t-1] * r[t]. So the index gets exactly the money you had at risk each
             day — more when you were heavier or leveraged, nothing while you were in cash.
excess = actual - benchmark: what picking and timing added over simply holding the index with that money.
"""
from datetime import date
from typing import Callable


def versus_benchmark(days: list[date], pnl_rows: list[dict], close: Callable[[str, date], float | None], benchmark_code: str) -> dict:
    """days[0] is the base day (the close before the period); later days are the period."""
    if len(days) < 2:
        return {"days": [], "actual": [], "benchmark": [], "excess": 0.0, "avg_mv": 0.0}
    rows = {r["day"]: r for r in pnl_rows}
    actual, bench = [], []
    cum = cum_b = 0.0
    prev = days[0]
    last_px = close(benchmark_code, prev)
    exposure = []
    for d in days[1:]:
        cum += (rows.get(d) or {}).get("pnl") or 0.0
        px = close(benchmark_code, d)
        mv_prev = (rows.get(prev) or {}).get("mv") or 0.0
        if px and last_px:
            cum_b += mv_prev * (px / last_px - 1)
        last_px = px or last_px
        exposure.append(mv_prev)
        actual.append(round(cum, 2))
        bench.append(round(cum_b, 2))
        prev = d
    return {
        "days": [d.isoformat() for d in days[1:]],
        "actual": actual,
        "benchmark": bench,
        "excess": round(actual[-1] - bench[-1], 2),
        "avg_mv": round(sum(exposure) / len(exposure), 2),
    }
