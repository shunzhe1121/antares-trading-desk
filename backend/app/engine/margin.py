"""Margin account roll-forward: from the last known debt and cash to today's, using the trades since.

Trade records from the investment ledger say only "buy" or "sell"; they do not say whether a buy was paid
with borrowed money (融资买入) or with cash in the account (担保品买入), nor whether a sale paid debt back.
So debt and cash cannot be read off the trades exactly. The rule used here: on each day, buying more than
was sold adds the difference to the debt; selling more than was bought adds the difference to cash. This
matches how a margin account is mostly used (buy on margin, keep sale proceeds as collateral), and the net
asset it implies is right whatever the true split was. A figure typed in from the broker resets both.
"""

from __future__ import annotations

from datetime import date

from .ledger import daily_flows


def roll_forward(cash: float, debt: float, events: list[dict], after: date, until: date) -> tuple[float, float]:
    """Cash and debt at the end of `until`, starting from their values at the end of `after`."""
    flows = daily_flows(events)
    repaid: dict[date, float] = {}
    for e in events:
        if e["kind"] == "MARGIN_REPAY" and after < e["trade_date"] <= until:
            repaid[e["trade_date"]] = repaid.get(e["trade_date"], 0.0) + abs(e["cash_delta"])
    for day in sorted(d for d in set(flows) | set(repaid) if after < d <= until):
        f = flows.get(day, {})
        bought = f.get("buy", 0.0) - f.get("sell", 0.0)
        if bought > 0:
            debt += bought
        else:
            cash -= bought
        cash += f.get("dividend", 0.0) - f.get("tax", 0.0) + f.get("interest", 0.0) + f.get("transfer", 0.0)
        pay = repaid.get(day, 0.0)
        cash -= pay
        debt = max(0.0, debt - pay)
        if cash < 0:  # spent more cash than there was: the broker lent the rest
            debt -= cash
            cash = 0.0
    return cash, debt


def ratios(mv: float, cash: float, debt: float) -> dict:
    total = mv + cash
    net = total - debt
    return {
        "total_asset": round(total, 2),
        "net_asset": round(net, 2),
        "liability": round(debt, 2),
        "cash": round(cash, 2),
        "leverage": round(total / net, 3) if net > 0 else None,
        "maintenance_ratio": round(total / debt, 3) if debt > 0 else None,
    }


def interest_paid(events: list[dict]) -> float:
    """Margin interest paid over all imported records (interest received is not netted against it)."""
    return round(-sum(e["cash_delta"] for e in events if e["kind"] == "INTEREST" and (e["cash_delta"] or 0) < 0), 2)
