"""Position and P&L math on a list of ledger events.

All functions are pure: they take plain event dicts (as produced by services.load_events) and
price lookups, so they are easy to test without a database.

Positions are aggregated per user across accounts. SHARE_IN / SHARE_OUT (moving shares between
one's own accounts) therefore cancel out and are ignored here.
"""
from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import date


@dataclass
class Lot:
    qty: float
    price: float  # cost per share incl. buy fees
    opened: date


@dataclass
class Holding:
    code: str
    name: str = ""
    qty: float = 0.0
    cost: float = 0.0  # moving-average total cost incl. fees
    lots: deque = field(default_factory=deque)
    first_open: date | None = None

    @property
    def avg_cost(self) -> float:
        return self.cost / self.qty if self.qty else 0.0


@dataclass
class RoundTrip:
    """A closed FIFO slice: bought on `opened`, sold on `closed`."""

    code: str
    name: str
    qty: float
    buy_price: float
    sell_price: float
    opened: date
    closed: date

    @property
    def pnl(self) -> float:
        return (self.sell_price - self.buy_price) * self.qty

    @property
    def ret(self) -> float:
        return self.sell_price / self.buy_price - 1 if self.buy_price else 0.0

    @property
    def hold_days(self) -> int:
        return (self.closed - self.opened).days


@dataclass
class Fill:
    """One buy or sell with the position as it stood just before it. Behaviour metrics and the fill
    tags (engine/review.fill_tags) are all read off these, so "added below cost" means one thing."""

    day: date
    code: str
    name: str
    side: str  # "BUY" or "SELL"
    qty: float
    price: float
    held_qty_before: float
    avg_cost_before: float
    time: str = ""  # "HH:MM" when the statement has it
    cleared: bool = False  # this sell emptied the position
    round_index: int | None = None  # index into LedgerState.campaigns; None for a sell with no known cost

    @property
    def is_add_to_loser(self) -> bool:
        return self.side == "BUY" and self.held_qty_before > 0 and self.price < self.avg_cost_before


@dataclass
class Campaign:
    """One round in a stock: from the buy that opens a position to the sell that clears it.

    The archive's unit of "one trade" as a person thinks of it: several buys and sells can belong to
    one round. `closed` is None while the position is still held. P&L is realized by average cost,
    which for a fully closed round equals the FIFO total.
    """

    code: str
    name: str
    opened: date
    closed: date | None = None
    buys: int = 0
    sells: int = 0
    buy_amount: float = 0.0
    sell_amount: float = 0.0
    fees: float = 0.0
    realized: float = 0.0
    peak_cost: float = 0.0  # most money tied up in the position at any point
    adds_below_cost: int = 0  # buys made below the running average cost (adding to a loser)
    last_sell_price: float | None = None


@dataclass
class LedgerState:
    holdings: dict[str, Holding]
    realized: list[tuple[date, str, float]]  # (day, code, realized pnl by avg cost)
    round_trips: list[RoundTrip]
    fills: list[Fill]  # every buy and sell, in order
    campaigns: list[Campaign] = field(default_factory=list)  # in order of opening
    # average cost of each holding at the start of the days asked for with replay(starts=...)
    day_start: dict[date, dict[str, float]] = field(default_factory=dict)

    @property
    def buys(self) -> list[Fill]:
        return [f for f in self.fills if f.side == "BUY"]


def replay(events: list[dict], until: date | None = None, starts: set[date] | None = None) -> LedgerState:
    holdings: dict[str, Holding] = {}
    realized: list[tuple[date, str, float]] = []
    trips: list[RoundTrip] = []
    fills: list[Fill] = []
    campaigns: list[Campaign] = []
    current: dict[str, int] = {}  # code -> index of its open round in campaigns
    day_start: dict[date, dict[str, float]] = {}

    for e in events:
        if until and e["trade_date"] > until:
            break
        if starts and e["trade_date"] in starts and e["trade_date"] not in day_start:
            day_start[e["trade_date"]] = {k: h.avg_cost for k, h in holdings.items() if h.qty > 1e-9}
        kind = e["kind"]
        if kind not in ("BUY", "SELL"):
            continue
        code = e["code"] or f"N:{e['name']}"
        h = holdings.setdefault(code, Holding(code=code, name=e["name"]))
        if e["name"]:
            h.name = e["name"]
        qty, fees = e["qty"], e["fees"]
        gross = e["amount"] or qty * e["price"]

        time = (e.get("trade_time") or "")[:5]
        if kind == "BUY":
            if h.qty == 0:
                h.first_open = e["trade_date"]
                current[code] = len(campaigns)
                campaigns.append(Campaign(code, h.name, e["trade_date"]))
            fact = Fill(e["trade_date"], code, h.name, "BUY", qty, e["price"], h.qty, h.avg_cost, time, round_index=current[code])
            fills.append(fact)
            h.qty += qty
            h.cost += gross + fees
            h.lots.append(Lot(qty, (gross + fees) / qty, e["trade_date"]))
            c = campaigns[current[code]]
            c.name = h.name
            c.buys += 1
            c.buy_amount += gross
            c.fees += fees
            c.peak_cost = max(c.peak_cost, h.cost)
            c.adds_below_cost += fact.is_add_to_loser
        else:
            sell_qty = min(qty, h.qty) if h.qty > 0 else 0.0
            fact = Fill(e["trade_date"], code, h.name, "SELL", qty, e["price"], h.qty, h.avg_cost, time, round_index=current.get(code))
            fills.append(fact)
            if sell_qty <= 0:
                continue  # sell without known cost basis (history starts later); no P&L to book
            proceeds_per = (gross - fees) / qty
            avg = h.avg_cost
            realized.append((e["trade_date"], code, (proceeds_per - avg) * sell_qty))
            c = campaigns[current[code]]
            c.sells += 1
            c.sell_amount += gross * sell_qty / qty
            c.fees += fees * sell_qty / qty
            c.realized += (proceeds_per - avg) * sell_qty
            c.last_sell_price = e["price"]
            h.cost -= avg * sell_qty
            h.qty -= sell_qty
            remaining = sell_qty
            while remaining > 1e-9 and h.lots:
                lot = h.lots[0]
                take = min(lot.qty, remaining)
                trips.append(RoundTrip(code, h.name, take, lot.price, proceeds_per, lot.opened, e["trade_date"]))
                lot.qty -= take
                remaining -= take
                if lot.qty <= 1e-9:
                    h.lots.popleft()
            if h.qty <= 1e-9:
                h.qty, h.cost, h.first_open = 0.0, 0.0, None
                h.lots.clear()
                campaigns[current.pop(code)].closed = e["trade_date"]
                fact.cleared = True

    open_holdings = {k: v for k, v in holdings.items() if v.qty > 1e-9}
    return LedgerState(open_holdings, realized, trips, fills, campaigns, day_start)


def daily_flows(events: list[dict]) -> dict[date, dict[str, float]]:
    """Per-day security cash flows: buys, sells, dividends, taxes, fees, interest."""
    out: dict[date, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for e in events:
        d = out[e["trade_date"]]
        k = e["kind"]
        if k == "BUY":
            d["buy"] += (e["amount"] or e["qty"] * e["price"]) + e["fees"]
        elif k == "SELL":
            d["sell"] += (e["amount"] or e["qty"] * e["price"]) - e["fees"]
        elif k == "DIVIDEND":
            d["dividend"] += abs(e["cash_delta"])
        elif k == "TAX":
            d["tax"] += abs(e["cash_delta"])
        elif k == "INTEREST":
            d["interest"] += e["cash_delta"]  # negative when paying margin interest
        elif k == "REPO":
            # a reverse repo is a cash loan: lending costs its fee, the maturity brings the interest back
            principal = e["amount"] or e["qty"] * e["price"]
            d["interest"] += e["cash_delta"] + principal if e["cash_delta"] < 0 else e["cash_delta"] - principal
        elif k in ("DEPOSIT", "WITHDRAW"):
            d["transfer"] += e["cash_delta"]
    return out


def holdings_qty_by_day(events: list[dict], days: list[date]) -> dict[date, dict[str, float]]:
    """End-of-day quantity per security for each requested day (days must be sorted)."""
    qty: dict[str, float] = defaultdict(float)
    result: dict[date, dict[str, float]] = {}
    i = 0
    evs = [e for e in events if e["kind"] in ("BUY", "SELL")]
    for day in days:
        while i < len(evs) and evs[i]["trade_date"] <= day:
            e = evs[i]
            code = e["code"] or f"N:{e['name']}"
            if e["kind"] == "BUY":
                qty[code] += e["qty"]
            else:
                qty[code] = max(0.0, qty[code] - e["qty"])
            i += 1
        result[day] = {k: v for k, v in qty.items() if v > 1e-9}
    return result


def daily_pnl(
    events: list[dict],
    days: list[date],
    close: "callable[[str, date], float | None]",
) -> list[dict]:
    """Mark-to-market P&L per trading day, independent of cash balances.

    pnl_t = MV_t - MV_{t-1} - buys_t + sells_t + dividends_t - taxes_t + interest_t

    Both ends of a day are valued with prices that are actually known. A security with no close on a day
    is carried at its last close. A security with no close yet at all is valued at the same price at both
    ends (today's close, else its trade price), so a missing history adds nothing instead of booking the
    whole position as one day's profit when the first price arrives. Such securities are listed under
    "missing" for that day, so the UI can say the figure leaves them out.
    """
    key = lambda e: e["code"] or f"N:{e['name']}"  # noqa: E731
    flows = daily_flows(events)
    qty_by_day = holdings_qty_by_day(events, days)
    trades = [e for e in events if e["kind"] in ("BUY", "SELL") and e.get("price")]
    traded_on: dict[date, dict[str, float]] = defaultdict(dict)
    for e in trades:
        traded_on[e["trade_date"]][key(e)] = e["price"]
    last_close: dict[str, float] = {}
    last_seen: dict[str, float] = {}  # last close or trade price, whichever is newer
    for e in trades:
        if days and e["trade_date"] < days[0]:
            last_seen[key(e)] = e["price"]

    out = []
    prev: date | None = None
    for day in days:
        now_q = qty_by_day[day]
        prev_q = qty_by_day[prev] if prev else {}
        today_px = traded_on.get(day, {})
        mv_prev = mv_now = 0.0
        missing = []
        for code in set(now_q) | set(prev_q) | set(today_px):
            q0, q1 = prev_q.get(code, 0.0), now_q.get(code, 0.0)
            c1 = close(code, day)
            p0 = last_close.get(code)
            p1 = c1 if c1 is not None else p0
            if p0 is None and p1 is None:
                p0 = p1 = today_px.get(code, last_seen.get(code, 0.0))
            elif p0 is None:
                p0 = p1
            if (c1 is None and q1) or (code not in last_close and q0):
                missing.append(code)
            mv_prev += q0 * p0
            mv_now += q1 * p1
            if c1 is not None:
                last_close[code] = c1
                last_seen[code] = c1
            elif code in today_px:
                last_seen[code] = today_px[code]
        f = flows.get(day, {})
        pnl = None
        if prev is not None:
            pnl = (
                mv_now - mv_prev - f.get("buy", 0) + f.get("sell", 0) + f.get("dividend", 0)
                - f.get("tax", 0) + f.get("interest", 0)
            )
        out.append({"day": day, "mv": mv_now, "pnl": pnl, "transfer": f.get("transfer", 0.0), "missing": sorted(missing)})
        prev = day
    return out


def day_pnl_by_code(events: list[dict], prev_day: date, day: date, close: "callable[[str, date], float | None]") -> dict[str, float]:
    """One day's P&L per security, by the same rule as daily_pnl, so the parts add up to the day's total:
    value at the close - value at the previous close - bought + sold + dividends - taxes. A security sold out
    today is included (its gain or loss is part of today's), with value zero at the close."""
    key = lambda e: e["code"] or f"N:{e['name']}"  # noqa: E731
    qty = holdings_qty_by_day(events, [prev_day, day])
    q0, q1 = qty[prev_day], qty[day]
    flow: dict[str, float] = defaultdict(float)
    traded_px: dict[str, float] = {}
    for e in events:
        if e["trade_date"] != day:
            continue
        k, amount = e["kind"], e["amount"] or e["qty"] * e["price"]
        if k == "BUY":
            flow[key(e)] -= amount + e["fees"]
            traded_px[key(e)] = e["price"]
        elif k == "SELL":
            flow[key(e)] += amount - e["fees"]
            traded_px[key(e)] = e["price"]
        elif k == "DIVIDEND":
            flow[key(e)] += abs(e["cash_delta"])
        elif k == "TAX":
            flow[key(e)] -= abs(e["cash_delta"])
    out = {}
    for code in set(q0) | set(q1) | set(flow):
        p0, p1 = close(code, prev_day), close(code, day)
        p0 = p0 if p0 is not None else (p1 if p1 is not None else traded_px.get(code, 0.0))
        p1 = p1 if p1 is not None else p0
        out[code] = q1.get(code, 0.0) * p1 - q0.get(code, 0.0) * p0 + flow[code]
    return out

