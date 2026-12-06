"""Glue between the database, the market provider and the pure engine functions."""
from __future__ import annotations

import logging
import re
import threading
import time as _time
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from itertools import pairwise

from sqlalchemy import delete, func, or_, select
from sqlalchemy import event as sa_event
from sqlalchemy.orm import Session

from .clock import cn, now_cn, today_cn
from .config import get_settings
from .engine import leaks, mood, review
from .engine.benchmark import versus_benchmark
from .engine.ledger import Fill, LedgerState, daily_pnl, day_pnl_by_code, replay
from .engine.margin import interest_paid, roll_forward
from .engine.margin import ratios as margin_ratios
from .importers.common import (
    REPO_KIND,
    TRADE_KINDS,
    NormalizedRow,
    is_repo,
    match_names,
)
from .market.provider import get_provider
from .models import (
    Account,
    AccountSnapshot,
    BoardDay,
    BoardFlowDay,
    DailyReview,
    MarketDay,
    PriceBar,
    SecurityName,
    Trade,
    User,
)

log = logging.getLogger(__name__)


# ---------------------------------------------------------------- users & import

def get_user(s: Session, name: str | None = None) -> User:
    name = name or get_settings().default_user
    u = s.scalar(select(User).where(User.name == name))
    if not u:
        u = User(name=name)
        s.add(u)
        s.flush()
    return u


def get_account(s: Session, user: User, label: str) -> Account | None:
    if not label:
        return None
    a = s.scalar(select(Account).where(Account.user_id == user.id, Account.label == label))
    if not a:
        a = Account(user_id=user.id, label=label, kind="margin" if "margin" in label or "两融" in label else "cash")
        s.add(a)
        s.flush()
    return a


def _name_map(s: Session) -> dict[str, str]:
    return {n.name: n.code for n in s.scalars(select(SecurityName))}


def remember_names(s: Session, rows: list[NormalizedRow]) -> None:
    known = {n.code for n in s.scalars(select(SecurityName))}
    for r in rows:
        if r.code and r.name and r.code not in known:
            s.add(SecurityName(code=r.code, name=r.name))
            known.add(r.code)
    s.flush()


def import_rows(s: Session, user: User, rows: list[NormalizedRow], window: tuple[date, date] | None = None) -> dict:
    """Insert rows, skipping ones already in the database (same identity, up to the same count).

    `window`: the rows are a complete copy of their source's buys and sells for these days (a ledger sync), so
    that source's earlier rows on those days are replaced, not merged."""
    received = len(rows)
    remember_names(s, rows)
    # Bring rows already stored by name only up to date, so name-only and coded copies of one fill match.
    resolve_missing_codes(s, user, use_provider=False)
    repair_trades(s, user)
    for r in rows:
        if r.kind in TRADE_KINDS and is_repo(r.code, r.name):
            r.kind = REPO_KIND
    names = _name_map(s)
    for r in rows:
        if not r.code and r.name in names:
            r.code = names[r.name]

    rows, removed = _by_precedence(s, user, rows, window)
    incoming = Counter(r.identity() for r in rows)
    existing = Counter(
        dict(
            s.execute(
                select(Trade.dedup_key, func.count())
                .where(Trade.user_id == user.id, Trade.dedup_key.in_(list(incoming)))
                .group_by(Trade.dedup_key)
            ).all()
        )
    )
    budget = {k: n - existing.get(k, 0) for k, n in incoming.items()}
    added = 0
    for r in rows:
        key = r.identity()
        if budget.get(key, 0) <= 0:
            continue
        budget[key] -= 1
        acc = get_account(s, user, r.account_label)
        s.add(
            Trade(
                user_id=user.id, account_id=acc.id if acc else None, trade_date=r.trade_date, trade_time=r.trade_time,
                kind=r.kind, code=r.code, name=r.name, qty=r.qty, price=r.price, amount=r.amount, fees=r.fees,
                cash_delta=r.cash_delta, source=r.source, dedup_key=key, note=r.note,
            )
        )
        added += 1
    s.flush()
    return {"received": received, "added": added - removed, "skipped": received - added}


# 同花顺投资账本 does not keep one shape for a day's trading: on the day itself it lists each fill without fees,
# once settled one row per order at the average price with fees. Broker exports always list each fill. Rows
# therefore cannot be matched one by one across sources or even across two ledger syncs, so buys and sells are
# reconciled per (day, side, stock): broker rows win, and a ledger sync replaces the ledger's own rows for the
# days it covers.
ORDER_LEVEL_SOURCES = ("mcp:",)


def _order_level(source: str) -> bool:
    return source.startswith(ORDER_LEVEL_SOURCES)


def _same_trading(s: Session, user: User, day: date, kind: str, code: str, name: str) -> list[Trade]:
    match = (Trade.code == code) | ((Trade.code == "") & (Trade.name == name)) if code else (Trade.name == name)
    return list(s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.trade_date == day, Trade.kind == kind, match)))


def _by_precedence(s: Session, user: User, rows: list[NormalizedRow], window: tuple[date, date] | None = None) -> tuple[list[NormalizedRow], int]:
    """Drop incoming ledger buys and sells already covered by broker rows, and delete stored rows the incoming
    ones supersede. Returns the rows left to insert and how many stored rows were deleted."""
    groups: dict[tuple, list[NormalizedRow]] = defaultdict(list)
    keep: list[NormalizedRow] = []
    for r in rows:
        if r.kind in ("BUY", "SELL"):
            groups[(r.trade_date, r.kind, r.code, r.name, _order_level(r.source))].append(r)
        else:
            keep.append(r)
    removed = 0
    if window:  # a ledger sync is the whole truth for its days: its earlier rows there go, kept or not below
        for t in s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.kind.in_(["BUY", "SELL"]), Trade.trade_date >= window[0],
                                               Trade.trade_date <= window[1], Trade.source.startswith(ORDER_LEVEL_SOURCES[0]))):
            s.delete(t)
            removed += 1
        s.flush()
    for (day, kind, code, name, order_level), group in groups.items():
        stored = _same_trading(s, user, day, kind, code, name)
        if order_level:
            if any(not _order_level(t.source) for t in stored):
                continue  # the broker's fill-level records already cover this
            stale = [t for t in stored if _order_level(t.source)]
        else:
            stale = [t for t in stored if _order_level(t.source)]
        for t in stale:
            s.delete(t)
        removed += len(stale)
        keep += group
    if removed:
        s.flush()
    return keep, removed


def save_snapshot(s: Session, user: User, meta: dict) -> None:
    snap = s.scalar(select(AccountSnapshot).where(AccountSnapshot.user_id == user.id, AccountSnapshot.as_of == meta["as_of"]))
    if not snap:
        snap = AccountSnapshot(user_id=user.id, as_of=meta["as_of"])
        s.add(snap)
    elif snap.source == "manual" and meta.get("source") != "manual":
        return  # a figure typed in from the broker is not overwritten by a sync the same day
    snap.total_asset = meta.get("total_asset", 0.0)
    snap.total_liability = meta.get("total_liability", 0.0)
    snap.cash = meta.get("cash", 0.0)
    snap.source = meta.get("source", "bridge")
    s.flush()


def resolve_missing_codes(s: Session, user: User, use_provider: bool = True) -> int:
    """Fill codes for trades that only carry a name (some margin exports have no code column).

    The dedup key is rewritten too, so a later import that has the code recognises the same fill.
    """
    missing = s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.code == "", Trade.kind.in_(["BUY", "SELL", "SHARE_IN", "SHARE_OUT"]))).all()
    if not missing:
        return 0
    names = _name_map(s)
    if use_provider and any(t.name not in names for t in missing):
        names.update(get_provider().code_by_name())
    fixed = 0
    guessed: dict[str, str | None] = {}
    for t in missing:
        code = names.get(t.name)
        if code is None and use_provider:
            # Written slightly differently (full-width letters, a "(QDII)"): take it only when exactly one name matches.
            if t.name not in guessed:
                exact = [m for m in match_names(t.name, names) if m["exact"]]
                guessed[t.name] = exact[0]["code"] if len(exact) == 1 else None
            code = guessed[t.name]
        if code:
            _set_code(t, code)
            fixed += 1
    s.flush()
    return fixed


def _set_code(t: Trade, code: str) -> None:
    """Give a name-only trade its code; the dedup key follows, so a later import with the code matches."""
    t.code = code
    t.dedup_key = t.dedup_key.replace(f"|N:{t.name}|", f"|{code}|", 1)


def missing_codes(s: Session, user: User) -> list[dict]:
    """Names still without a code after the automatic lookup, each with the closest names that have one."""
    rows = s.execute(
        select(Trade.name, func.count()).where(Trade.user_id == user.id, Trade.code == "", Trade.kind.in_(["BUY", "SELL", "SHARE_IN", "SHARE_OUT"]))
        .group_by(Trade.name).order_by(func.count().desc())
    ).all()
    if not rows:
        return []
    names = {**get_provider().code_by_name(), **_name_map(s)}
    return [{"name": name, "trades": n, "candidates": match_names(name, names)} for name, n in rows]


def assign_code(s: Session, user: User, name: str, code: str) -> int:
    """The user tells us the code of a name the trade records carry without one."""
    code = code.strip()
    if not re.fullmatch(r"\d{6}", code):
        raise ValueError("股票代码是 6 位数字")
    if not s.get(SecurityName, code):
        s.add(SecurityName(code=code, name=name))
    trades = s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.code == "", Trade.name == name)).all()
    for t in trades:
        _set_code(t, code)
    s.flush()
    return len(trades)


def clear_trading_data(s: Session, user: User) -> dict:
    """Remove what came from imports and what was derived from it; rules, plan cards and settings stay."""
    from sqlalchemy import delete

    from .models import AlertEvent, Signal

    out = {}
    for model in (Trade, AccountSnapshot, DailyReview, AlertEvent, Signal, Account):
        out[model.__tablename__] = s.execute(delete(model).where(model.user_id == user.id)).rowcount or 0
    s.flush()
    return out


def repair_trades(s: Session, user: User) -> int:
    """Bring stored rows up to today's rules; safe to run any number of times.

    - rows filled with a code later keep a name-based dedup key: rewrite it to the code;
    - reverse repos stored as stock buys / sells (older imports) become REPO rows;
    - order-level rows (同花顺投资账本) for a day and stock that also has fill-level rows are dropped.
    """
    fixed = 0
    for t in s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.code != "", Trade.dedup_key.like("%|N:%"))):
        t.dedup_key = t.dedup_key.replace(f"|N:{t.name}|", f"|{t.code}|", 1)
        fixed += 1
    for t in s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.kind.in_(list(TRADE_KINDS)))):
        if is_repo(t.code, t.name):
            t.dedup_key = t.dedup_key.replace(f"|{t.kind}|", f"|{REPO_KIND}|", 1)
            t.kind = REPO_KIND
            fixed += 1
    fill_level = {(t.trade_date, t.kind, t.code or t.name) for t in s.scalars(select(Trade).where(
        Trade.user_id == user.id, Trade.kind.in_(["BUY", "SELL"]), ~Trade.source.startswith(ORDER_LEVEL_SOURCES[0])))}
    for t in s.scalars(select(Trade).where(Trade.user_id == user.id, Trade.kind.in_(["BUY", "SELL"]), Trade.source.startswith(ORDER_LEVEL_SOURCES[0]))):
        if (t.trade_date, t.kind, t.code or t.name) in fill_level:
            s.delete(t)
            fixed += 1
    s.flush()
    return fixed


_EVENT_COLS = ("trade_date", "trade_time", "kind", "code", "name", "qty", "price", "amount", "fees", "cash_delta")


def load_events(s: Session, user: User) -> list[dict]:
    """Every record of the user, oldest first. The list is shared between requests (see `ledger`):
    read it, never change it."""
    return ledger(s, user)[0]


def ledger(s: Session, user: User) -> tuple[list[dict], LedgerState]:
    """The user's records and their replay, kept in memory until a Trade row is written. Reading and
    replaying years of fills on every page request is what made pages slow; trades only change through
    this app, so a write is the only thing that can make this stale (see _trades_changed)."""
    key = (id(s.get_bind()), user.id)
    hit = _LEDGER.get(key)
    if hit and hit[0] == _LEDGER_GEN[0] and not s.info.get("trades_touched"):
        return hit[1], hit[2]
    gen = _LEDGER_GEN[0]
    cols = [getattr(Trade, c) for c in _EVENT_COLS]
    rows = s.execute(select(*cols).where(Trade.user_id == user.id).order_by(Trade.trade_date, Trade.trade_time, Trade.id)).all()
    events = [dict(zip(_EVENT_COLS, r)) for r in rows]
    state = replay(events)
    if not s.info.get("trades_touched"):  # a session with unsaved changes sees data no one else does yet
        _LEDGER[key] = (gen, events, state)
    return events, state


_LEDGER: dict[tuple[int, int], tuple[int, list[dict], LedgerState]] = {}
_LEDGER_GEN = [0]


def _trades_changed(session: Session) -> None:
    _LEDGER_GEN[0] += 1
    _LEDGER.clear()


@sa_event.listens_for(Session, "after_flush")
def _note_trade_writes(session: Session, _ctx) -> None:
    if any(isinstance(o, Trade) for o in (*session.new, *session.dirty, *session.deleted)):
        session.info["trades_touched"] = True
        _trades_changed(session)


@sa_event.listens_for(Session, "do_orm_execute")
def _note_bulk_writes(state) -> None:
    if (state.is_delete or state.is_update) and Trade.__table__ in {m.local_table for m in state.all_mappers}:
        state.session.info["trades_touched"] = True
        _trades_changed(state.session)


@sa_event.listens_for(Session, "after_commit")
@sa_event.listens_for(Session, "after_rollback")
def _settle_trade_writes(session: Session) -> None:
    # Another request may have cached the old rows while this one was writing: drop it once more now.
    if session.info.pop("trades_touched", False):
        _trades_changed(session)


# ---------------------------------------------------------------- prices

_TRIED: dict[tuple[str, date], float] = {}  # (code, start) -> when we last asked for its full history


# A day's bar is final only after the close has settled; before that the source returns the live price as
# "today's close", and a bar saved then would never be replaced (only missing days are fetched).
BAR_FINAL_AT = time(15, 30)


def last_final_day() -> date:
    """The latest day whose daily bar can be stored (Beijing time)."""
    now = now_cn()
    return now.date() if now.time() >= BAR_FINAL_AT else now.date() - timedelta(days=1)


def _ensure_bars(s: Session, code: str, start: date, end: date, have: dict[date, float], retry_after: float = 1800) -> None:
    """Download whatever daily closes `code` is missing between start and end into the cache table.

    The one place closes are fetched; `have` is what is already cached (it is filled in place).
    A history that starts after `start` (new listing, long suspension, delisted) is asked for again
    only after `retry_after` seconds, so it does not cost a request on every refresh.
    """
    last_day = min(end, last_final_day())
    if have and min(have) <= start + timedelta(days=7):
        need_from = max(have) + timedelta(days=1)
    elif _time.monotonic() - _TRIED.get((code, start), -1e9) < retry_after:
        need_from = max(have) + timedelta(days=1) if have else last_day + timedelta(days=1)
    else:
        need_from = start
    if need_from > last_day:
        return
    bars = get_provider().daily_closes(code, need_from, end)
    _TRIED[(code, start)] = _time.monotonic()
    for d, c in bars.items():
        if d not in have and d <= last_day:
            s.add(PriceBar(code=code, bar_date=d, close=c))
            have[d] = c
    s.flush()


_RECHECKED: dict[str, date] = {}


def recheck_recent_bars(s: Session, days: int = 10) -> int:
    """Download the last days' closes again for every stock cached in that window and correct any that
    differ, dropping bars of days not yet final. Bars saved mid-session by older versions hold a live
    price as the close and would otherwise stay wrong for good (it showed as a wrong previous close in
    today's P&L). Runs once per final day; returns how many bars changed."""
    final = last_final_day()
    if _RECHECKED.get("day") == final:
        return 0
    start = final - timedelta(days=days)
    codes = s.scalars(select(PriceBar.code).where(PriceBar.bar_date >= start).distinct()).all()
    changed, failed = 0, False
    for code in codes:
        rows = {b.bar_date: b for b in s.scalars(select(PriceBar).where(PriceBar.code == code, PriceBar.bar_date >= start))}
        for d, row in rows.items():
            if d > final:
                s.delete(row)
                changed += 1
        try:
            fresh = get_provider().daily_closes(code, start, final)
        except Exception:
            failed = True
            continue
        for d, c in fresh.items():
            row = rows.get(d)
            if row is not None and d <= final and abs(row.close - c) > 1e-6:
                row.close = c
                changed += 1
    s.flush()
    if not failed:
        _RECHECKED["day"] = final
    if changed:
        log.info("corrected %d cached closes", changed)
    return changed


class PriceBook:
    """Close prices from the DB cache, fetched on demand; today can be overridden by live quotes."""

    def __init__(self, s: Session):
        self.s = s
        self.cache: dict[str, dict[date, float]] = defaultdict(dict)
        self.live: dict[str, float] = {}
        self.today = today_cn()

    def load(self, codes: set[str], start: date, end: date, fetch: bool = False) -> None:
        """Read cached closes. Only the background refresh passes fetch=True; page requests never wait on the network."""
        codes = {c for c in codes if c and not c.startswith("N:")}
        if not codes:
            return
        for b in self.s.scalars(select(PriceBar).where(PriceBar.code.in_(codes), PriceBar.bar_date >= start, PriceBar.bar_date <= end)):
            self.cache[b.code][b.bar_date] = b.close
        if fetch:
            for code in sorted(codes):
                _ensure_bars(self.s, code, start, end, self.cache[code])

    def close(self, code: str, d: date) -> float | None:
        if d == self.today and code in self.live:
            return self.live[code]
        return self.cache.get(code, {}).get(d)


def trading_days(s: Session, start: date, end: date) -> list[date]:
    """The market's trading days: from the calendar source, else every day any cached stock has a bar."""
    days = get_provider().trading_days(start, end)
    if days:
        return days
    days = sorted(s.scalars(select(PriceBar.bar_date).distinct().where(PriceBar.bar_date >= start, PriceBar.bar_date <= end)))
    if days:
        return days
    out, d = [], start
    while d <= end:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


# ---------------------------------------------------------------- analytics

def _period_start(period: str, today: date) -> date:
    if period == "month":
        return today.replace(day=1)
    if period == "year":
        return today.replace(month=1, day=1)
    if period == "all":
        return date.min
    return today - timedelta(days=today.weekday())  # week: Monday


def build_context(s: Session, user: User, lookback_days: int = 400, live: bool = True, fetch: bool = False) -> dict:
    events, state = ledger(s, user)
    today = today_cn()
    start = today - timedelta(days=lookback_days)
    days = [d for d in trading_days(s, start - timedelta(days=10), today) if d <= today]
    codes = {c for e in events if e["kind"] in ("BUY", "SELL") and e["trade_date"] >= start - timedelta(days=10) for c in [e["code"]]}
    codes |= set(state.holdings)
    codes.add(get_settings().benchmark_code)
    book = PriceBook(s)
    book.load(codes, days[0] if days else start, today, fetch=fetch)
    if live and state.holdings:
        quotes = get_provider().quotes([c for c in state.holdings if not c.startswith("N:")] + [get_settings().benchmark_code])
        book.live = {c: q["price"] for c, q in quotes.items() if q.get("price")}
        if book.live and (not days or days[-1] != today) and today.weekday() < 5:
            days.append(today)
    pnl_rows = daily_pnl(events, days, book.close) if days else []
    return {"events": events, "days": days, "state": state, "book": book, "pnl": pnl_rows, "today": today}


def positions_payload(ctx: dict, s: Session, user: User) -> dict:
    book: PriceBook = ctx["book"]
    days = ctx["days"]
    last_day = days[-1] if days else ctx["today"]
    prev_day = days[-2] if len(days) > 1 else None
    rows = []
    total_mv = 0.0
    # Today's P&L per stock on the same rule as the day's total (ledger.daily_pnl), so buys and sells made
    # today count, and the parts, including stocks sold out today, add up to the figure on the home page.
    by_code = day_pnl_by_code(ctx["events"], prev_day, last_day, book.close) if prev_day else {}
    for code, h in ctx["state"].holdings.items():
        prev = book.close(code, prev_day) if prev_day else None
        price = book.close(code, last_day) or prev
        price = price or h.avg_cost
        mv = price * h.qty
        total_mv += mv
        rows.append({
            "code": code, "name": h.name, "qty": h.qty, "avg_cost": round(h.avg_cost, 4), "price": price,
            "mv": round(mv, 2), "pnl": round(mv - h.cost, 2), "pnl_pct": round(mv / h.cost - 1, 4) if h.cost else 0.0,
            "day_pct": round(price / prev - 1, 4) if prev else None,
            "day_pnl": round(by_code[code], 2) if code in by_code else None,
            "hold_days": (ctx["today"] - h.first_open).days if h.first_open else None,
        })
    margin = margin_payload(ctx, s, user, total_mv)
    net = margin["net_asset"] or total_mv
    # The current round, earlier rounds and the latest open plan card, for the presented holding card.
    from .models import Plan

    open_round = {c.code: c for c in ctx["state"].campaigns if c.closed is None}
    past: dict[str, dict] = {}
    for c in ctx["state"].campaigns:
        if c.closed is not None:
            h = past.setdefault(c.code, {"rounds": 0, "wins": 0, "pnl": 0.0})
            h["rounds"] += 1
            h["wins"] += c.realized > 0
            h["pnl"] = round(h["pnl"] + c.realized, 2)
    plans = {}
    for pl in s.scalars(select(Plan).where(Plan.user_id == user.id, Plan.status == "open").order_by(Plan.created_at)):
        plans[pl.code] = {"stop": pl.stop_price, "target": pl.target_price, "buy": pl.buy_price, "time_stop": pl.time_stop.isoformat() if pl.time_stop else None}
    for r in rows:
        r["share_of_net"] = round(r["mv"] / net, 4) if net else None
        c = open_round.get(r["code"])
        r["round"] = {"opened": c.opened.isoformat(), "buys": c.buys, "sells": c.sells, "adds_below_cost": c.adds_below_cost, "realized": round(c.realized, 2)} if c else None
        r["history"] = past.get(r["code"], {"rounds": 0, "wins": 0, "pnl": 0.0})
        r["plan"] = plans.get(r["code"])
    rows.sort(key=lambda r: -r["mv"])
    held = set(ctx["state"].holdings)
    names = {e["code"] or f"N:{e['name']}": e["name"] for e in ctx["events"] if e["trade_date"] == last_day}
    closed_today = sorted(({"code": c, "name": names.get(c, c), "day_pnl": round(v, 2)} for c, v in by_code.items() if c not in held and abs(v) >= 0.005),
                          key=lambda r: -abs(r["day_pnl"]))
    today_row = ctx["pnl"][-1] if ctx["pnl"] else None
    return {"as_of": last_day.isoformat(), "total_mv": round(total_mv, 2), "positions": rows, "margin": margin, "closed_today": closed_today,
            "today_pnl": round(today_row["pnl"], 2) if today_row and today_row["pnl"] is not None else None}


def _margin_anchor(s: Session, user: User) -> AccountSnapshot | None:
    """The figures the debt and cash are rolled forward from. Numbers typed in from the broker win over
    synced ones: the investment ledger's account totals can lag its trades by days."""
    q = select(AccountSnapshot).where(AccountSnapshot.user_id == user.id)
    newest = AccountSnapshot.as_of.desc(), AccountSnapshot.id.desc()
    return s.scalar(q.where(AccountSnapshot.source == "manual").order_by(*newest)) or s.scalar(q.order_by(*newest))


def margin_payload(ctx: dict, s: Session, user: User, total_mv: float) -> dict:
    """Debt, cash and the ratios now: the last anchor rolled forward with the trades since
    (engine/margin.roll_forward), valued with today's prices."""
    snap = _margin_anchor(s, user)
    paid = interest_paid(ctx["events"])
    if not snap:
        return {"as_of": None, "source": None, "rolled_days": 0, "interest_paid": paid, **margin_ratios(total_mv, 0.0, 0.0)}
    cash, debt = roll_forward(snap.cash, snap.total_liability, ctx["events"], snap.as_of, ctx["today"])
    rolled = len({e["trade_date"] for e in ctx["events"] if snap.as_of < e["trade_date"] <= ctx["today"]})
    return {"as_of": snap.as_of.isoformat(), "source": snap.source, "rolled_days": rolled, "interest_paid": paid,
            **margin_ratios(total_mv, cash, debt)}


RISK_LOOKBACK = 400  # days of history the drawdown high is looked for in


def account_tiers(s: Session, user: User) -> tuple[float, float, list[dict]]:
    """Net assets and market value now, and the account's drawdown tier at each close of the last RISK_LOOKBACK days, by
    the user's own rules (engine/risk). Its own window, so every caller sees the same high."""
    from .engine.risk import drawdown_tiers, unit_nav

    cfg = settings_payload(s, user)
    ctx = build_context(s, user, lookback_days=RISK_LOOKBACK)
    pos = positions_payload(ctx, s, user)
    net = pos["margin"]["net_asset"]
    return net, pos["total_mv"], drawdown_tiers(unit_nav(ctx["pnl"], net), cfg["dd_cool"], cfg["dd_stop"], int(cfg["cool_days"]))


def risk_payload(s: Session, user: User, env: dict | None = None) -> dict:
    """The user's own risk rules applied to the account now: drawdown tier (engine/risk) and the limits
    position sizing works with. `env` is the market environment (market_env_payload) when known."""
    from .engine.risk import today_tier

    cfg = settings_payload(s, user)
    net, mv, tiers = account_tiers(s, user)
    dd = today_tier(tiers)
    on = bool((r := _rule(s, user, "DRAWDOWN_TIER")) and r.enabled)  # the cooling-off reminder is a rule the user can switch off
    weak = bool(env and env.get("weak"))
    return {
        "net": round(net, 2),
        "holdings_share": round(mv / net, 4) if net > 0 else None,  # market value / net assets now
        "risk_pct": cfg["risk_per_trade"],
        **dd,
        "enabled": on,
        "risk_mult": dd["risk_mult"] if on else 1.0,
        "weak": weak,
        "single_cap": cfg["cap_single_weak"] if weak else cfg["cap_single"],
        "total_cap": cfg["cap_total_weak"] if weak else None,
    }


def position_size_payload(s: Session, user: User, buy: float, stop: float) -> dict:
    from .engine.risk import position_size

    r = risk_payload(s, user, market_env_cached(s, user))
    z = position_size(r["net"], r["risk_pct"], r["risk_mult"], buy, stop, r["single_cap"])
    after = (r["holdings_share"] or 0) + z["share_of_net"] if r["net"] > 0 else None
    return {**z, "holdings_after": round(after, 4) if after is not None else None, "risk": r}


def save_broker_margin(s: Session, user: User, liability: float, ratio: float) -> dict:
    """Anchor on the two figures every broker app shows: debt, and the maintenance ratio
    (= (cash + holdings) / debt). Cash is what is left of the total after today's holdings."""
    if liability < 0 or (liability > 0 and ratio <= 1.0):
        raise ValueError("维持担保比例应大于 100%")
    ctx = build_context(s, user, lookback_days=10)
    total_mv = positions_payload(ctx, s, user)["total_mv"]
    total = ratio * liability if liability > 0 else total_mv
    save_snapshot(s, user, {"as_of": ctx["today"], "total_asset": total, "total_liability": liability,
                            "cash": max(0.0, total - total_mv), "source": "manual"})
    return positions_payload(build_context(s, user, lookback_days=10), s, user)["margin"]


def versus_payload(ctx: dict, period: str = "week") -> dict:
    """Your cumulative P&L over the period against the same money held in the benchmark."""
    days = ctx["days"]
    start = _period_start(period, ctx["today"])
    base = [d for d in days if d < start]
    period_days = ([base[-1]] if base else []) + [d for d in days if d >= start]
    return {"period": period, **versus_benchmark(period_days, ctx["pnl"], ctx["book"].close, get_settings().benchmark_code)}


def dashboard_payload(ctx: dict, s: Session, user: User) -> dict:
    pos = positions_payload(ctx, s, user)
    today_row = ctx["pnl"][-1] if ctx["pnl"] else None
    movers = [p for p in pos["positions"] if p["day_pct"] is not None]
    best = max(movers, key=lambda p: p["day_pct"], default=None)
    worst = min(movers, key=lambda p: p["day_pct"], default=None)
    best_pnl = max(movers, key=lambda p: p["day_pnl"] or 0, default=None)
    worst_pnl = min(movers, key=lambda p: p["day_pnl"] or 0, default=None)
    m = pos["margin"]
    names = {p["code"]: p["name"] for p in pos["positions"]}
    today_pnl = today_row["pnl"] if today_row and today_row["pnl"] is not None else 0.0
    return {
        "as_of": pos["as_of"],
        "today_pnl": round(today_pnl, 2),
        "today_pnl_pct": round(today_pnl / (m["net_asset"] - today_pnl), 4) if m["net_asset"] and m["net_asset"] != today_pnl else None,
        "total_mv": pos["total_mv"],
        "position_count": len(pos["positions"]),
        "top_share": pos["positions"][0]["share_of_net"] if pos["positions"] else None,
        "margin": m,
        "movers": {"best": best, "worst": worst, "best_pnl": best_pnl, "worst_pnl": worst_pnl},
        "star": star_state(today_pnl, m),
        # holdings left out of today's figure because a price is missing
        "pnl_missing": [names.get(c, c) for c in (today_row or {}).get("missing", [])],
    }


def star_state(today_pnl: float, m: dict) -> dict:
    """Inputs for the Antares star: size ~ net asset, brightness ~ today's P&L, ring tilt ~ leverage."""
    net = m.get("net_asset") or 0.0
    ret = today_pnl / net if net else 0.0
    return {
        "size": round(min(1.6, max(0.6, (net / 500_000) ** 0.3)), 3),
        "brightness": round(max(0.25, min(1.0, 0.6 + ret * 8)), 3),
        "ring_tilt": round(min(1.2, max(0.0, ((m.get("leverage") or 1.0) - 1.0) * 1.5)), 3),
        "day_return": round(ret, 4),
    }


def equity_payload(ctx: dict) -> dict:
    """Cumulative P&L per day, with what was bought and sold that day (the review river draws trades as branches)."""
    flows: dict[date, dict[str, float]] = defaultdict(lambda: {"buy": 0.0, "sell": 0.0})
    for e in ctx["events"]:
        if e["kind"] in ("BUY", "SELL"):
            flows[e["trade_date"]]["buy" if e["kind"] == "BUY" else "sell"] += abs(e["amount"] or (e["qty"] or 0) * (e["price"] or 0))
    cum = 0.0
    series = []
    for r in ctx["pnl"]:
        cum += r["pnl"] or 0.0
        f = flows.get(r["day"], {"buy": 0.0, "sell": 0.0})
        series.append({"day": r["day"].isoformat(), "pnl": round(r["pnl"] or 0.0, 2), "cum_pnl": round(cum, 2), "mv": round(r["mv"], 2),
                       "buy": round(f["buy"], 2), "sell": round(f["sell"], 2)})
    return {"series": series}


def tagged_fills(s: Session, user: User, state: LedgerState) -> list[dict]:
    """Every fill in `state` with its tags (engine/review.fill_tags), in order. "Bought high" compares the
    price with the stock's last cached close before that day; "no plan card" is only judged from the day
    the first plan card was written, since before that there was nothing to follow."""
    from .models import Plan

    plans: dict[str, date] = {}
    for p in s.scalars(select(Plan).where(Plan.user_id == user.id)):
        d = cn(p.created_at).date()
        plans[p.code] = min(plans.get(p.code, d), d)
    first_plan = min(plans.values(), default=None)

    buys = [f for f in state.fills if f.side == "BUY" and not f.code.startswith("N:")]
    closes: dict[str, list[tuple[date, float]]] = defaultdict(list)
    if buys:
        q = select(PriceBar.code, PriceBar.bar_date, PriceBar.close).where(
            PriceBar.code.in_({f.code for f in buys}), PriceBar.bar_date >= min(f.day for f in buys) - timedelta(days=30)
        ).order_by(PriceBar.code, PriceBar.bar_date)
        for code, d, c in s.execute(q):
            closes[code].append((d, c))

    def prev_close(f: Fill) -> float | None:
        series = closes.get(f.code) if f.side == "BUY" else None
        if not series:
            return None
        i = bisect_left(series, (f.day,))
        if i == 0 or (f.day - series[i - 1][0]).days > 15:  # no close shortly before: unknown
            return None
        return series[i - 1][1]

    def planned(f: Fill) -> bool | None:
        if first_plan is None or f.day < first_plan:
            return None
        return f.code in plans and plans[f.code] <= f.day

    return review.tag_fills(state.fills, prev_close, planned)


def leaks_payload(ctx: dict, s: Session, user: User) -> dict:
    state, events, book = ctx["state"], ctx["events"], ctx["book"]
    tagged = tagged_fills(s, user, state)
    return {
        "habit_tags": review.tag_stats(state.campaigns, review.round_tags(tagged)),
        "trade_stats": leaks.trade_stats(state.campaigns),
        "disposition": leaks.disposition_effect([e for e in events if e["trade_date"] >= ctx["days"][0]] if ctx["days"] else events, book.close),
        "add_to_loser": leaks.add_to_loser(state),
        "tilt": leaks.tilt_index(events, ctx["pnl"]),
        "deposits_after_drawdown": leaks.deposits_after_drawdown(ctx["pnl"], account_tiers(s, user)[2]),
        "sold_too_early": leaks.sold_too_early(events, ctx["days"], book.close),
    }


def weekly_violations(ctx: dict, s: Session, user: User, since: date) -> dict:
    adds = [b for b in ctx["state"].buys if b.day >= since and b.is_add_to_loser]
    deposits = [r for r in leaks.deposits_after_drawdown(ctx["pnl"], account_tiers(s, user)[2])["items"] if r["day"] >= since.isoformat()]
    wins_sold = [t for t in ctx["state"].round_trips if t.closed >= since and t.pnl > 0]
    return {
        "add_to_loser": [{"day": b.day.isoformat(), "code": b.code, "price": b.price, "avg_cost": round(b.avg_cost_before, 3)} for b in adds],
        "deposits_after_drawdown": deposits,
        "winners_sold": len({(t.code, t.closed) for t in wins_sold}),
    }


def market_status(s: Session, user: User) -> dict:
    """Which quote sites are answering, and how far back each current holding has daily closes."""
    provider = get_provider()
    state = ledger(s, user)[1]
    held = sorted(c for c in state.holdings if not c.startswith("N:"))
    latest = dict(s.execute(select(PriceBar.code, func.max(PriceBar.bar_date)).where(PriceBar.code.in_(held)).group_by(PriceBar.code)).all()) if held else {}
    names = {c: h.name or c for c, h in state.holdings.items()}
    stale_before = today_cn() - timedelta(days=7)
    missing = [names.get(c, c) for c in held if not latest.get(c) or latest[c] < stale_before]
    return {
        "provider": provider.name,
        "sources": provider.status() if hasattr(provider, "status") else {},
        "held": len(held),
        "with_history": len(held) - len(missing),
        "missing": missing,
    }


def in_trading_hours(now: datetime) -> bool:
    t = now.time()
    return now.weekday() < 5 and (time(9, 30) <= t <= time(11, 31) or time(13, 0) <= t <= time(15, 1))


# ---------------------------------------------------------------- market mood & sectors

MOOD_DAYS = 20  # mood history kept on screen
ROTATION_DAYS = 10  # sector rotation matrix width


def market_day(s: Session) -> date:
    """The trading day the market data is about: today, or the last trading day on a weekend / holiday."""
    today = now_cn().date()
    days = trading_days(s, today - timedelta(days=14), today)
    return days[-1] if days else today


def market_mood(s: Session) -> dict:
    """Indices, breadth, turnover, the move distribution and limit-up / limit-down stats, live."""
    p = get_provider()
    day = market_day(s)
    idx = p.indices()
    zt = p.limit_pool("zt", day)
    limits = mood.limit_summary(zt, p.limit_pool("dt", day), p.limit_pool("zb", day)) if zt else None
    return {
        "as_of": now_cn().isoformat(timespec="seconds"),
        "day": day.isoformat(),
        "trading": in_trading_hours(now_cn()),
        "indices": idx.get("indices", []),
        "breadth": idx.get("breadth"),
        "turnover": idx.get("turnover"),
        "data_day": idx.get("day"),  # the day the index figures are about (the last session's before the open)
        "source": idx.get("source"),
        "distribution": mood.distribution(p.distribution()),
        "limits": limits,
        "saved_at": _saved_at(p, "indices", "distribution"),
    }


def _saved_at(p, *keys: str) -> str | None:
    """Set when the live site failed and these views come from the last copy kept on disk (market/provider.SavedAnswers)."""
    return p.saved_at(*keys) if hasattr(p, "saved_at") else None


def market_boards(s: Session, user: User) -> dict:
    """Sector boards today, and the board each current holding belongs to."""
    p = get_provider()
    held = {c: h.name or c for c, h in ledger(s, user)[1].holdings.items() if not c.startswith("N:")}
    l2 = p.boards("l2")
    rank = {b["name"]: i + 1 for i, b in enumerate(sorted(l2, key=lambda b: b["pct"], reverse=True))}
    by_name = {b["name"]: b for b in l2}
    industry = p.industries(sorted(held))
    quotes = p.quotes(sorted(held)) if held else {}
    holdings = []
    for code, name in held.items():
        ind = industry.get(code)
        b = by_name.get(ind) if ind else None
        holdings.append({
            "code": code,
            "name": name,
            "pct": quotes.get(code, {}).get("pct"),
            "industry": ind,
            "board": {"code": b["code"], "pct": b["pct"], "rank": rank[b["name"]], "of": len(l2)} if b else None,
        })
    holdings.sort(key=lambda h: (h["board"] is None, -(h["board"] or {}).get("pct", 0)))
    return {
        "l1": p.boards("l1"),
        "l2": l2,
        "concepts_up": p.boards("concept", 10, False),
        "concepts_down": p.boards("concept", 10, True),
        "holdings": holdings,
        "source": (l2 or [{}])[0].get("source"),  # 新浪 when Eastmoney is down: a different industry list, and no l1
        "saved_at": _saved_at(p, "boards:l1:None:False", "boards:l2:None:False", "boards:concept:10:False", "boards:concept:10:True"),
    }


def market_history(s: Session) -> dict:
    """Mood over the last few weeks and the first-level sector rotation matrix, from what has been saved."""
    days = list(s.scalars(select(MarketDay).order_by(MarketDay.day.desc()).limit(MOOD_DAYS)))[::-1]
    since = today_cn() - timedelta(days=ROTATION_DAYS * 3)
    rows = s.execute(select(BoardDay.day, BoardDay.name, BoardDay.pct).where(BoardDay.level == "l1", BoardDay.day >= since)).all()
    return {
        "mood": [
            {"day": d.day.isoformat(), "up": d.up, "down": d.down, "flat": d.flat, "turnover": d.turnover, "zt": d.zt, "dt": d.dt, "zb": d.zb, "max_streak": d.max_streak,
             "seal_rate": round(d.zt / (d.zt + d.zb), 4) if d.zt is not None and d.zb is not None and d.zt + d.zb else None}
            for d in days
        ],
        "rotation": mood.rotation([(d, n, p) for d, n, p in rows], ROTATION_DAYS),
    }


# ---------------------------------------------------------------- market environment (rule 4)

ENV_KEYS = ("hs300_pe", "hs300", "all_pe", "all_amount", "cyb", "bond_cn10", "bond_us10", "margin", "margin_share", "float_mv")
ENV_YEARS = 6  # history kept: the stock-bond spread's percentile looks back five years
ENV_EVERY = 3 * 3600  # seconds between downloads of the latest days of one series
_env_fetched: dict[str, float] = {}
_env_cache: dict[str, tuple[float, dict]] = {}


def refresh_env(s: Session, force: bool = False) -> dict[str, int]:
    """Download the environment series into env_days: the whole history the first time, the last few
    weeks afterwards (the margin balance for a day arrives the next morning). Background jobs only."""
    import time as _time

    from .models import EnvDay

    p = get_provider()
    saved = {}
    # a series that is no longer kept (renamed, or read from the wrong column before) goes
    s.execute(delete(EnvDay).where(EnvDay.key.not_in(ENV_KEYS)))
    for key in ENV_KEYS:
        if not force and _time.monotonic() - _env_fetched.get(key, -1e9) < ENV_EVERY:
            continue
        last = s.scalar(select(func.max(EnvDay.day)).where(EnvDay.key == key))
        start = last - timedelta(days=30) if last else today_cn() - timedelta(days=365 * ENV_YEARS)
        got = p.env_series(key, start) if hasattr(p, "env_series") else {}
        if not got:
            continue
        _env_fetched[key] = _time.monotonic()
        have = {r.day: r for r in s.scalars(select(EnvDay).where(EnvDay.key == key, EnvDay.day >= min(got)))}
        for d, v in got.items():
            if d in have:
                have[d].value = v
            else:
                s.add(EnvDay(key=key, day=d, value=v))
        saved[key] = len(got)
    if saved:
        s.flush()
        _env_cache.clear()
    return saved


def market_env_payload(s: Session, user: User) -> dict:
    """The environment card and the caps the user's rule 4 gives today, from what is saved (engine/env)."""
    from .engine.env import environment
    from .models import EnvDay

    since = today_cn() - timedelta(days=365 * ENV_YEARS)
    series: dict[str, dict] = {k: {} for k in ENV_KEYS}
    for key, day, value in s.execute(select(EnvDay.key, EnvDay.day, EnvDay.value).where(EnvDay.day >= since)):
        series.setdefault(key, {})[day] = value
    mood_days = [{"day": d.day, "up": d.up, "down": d.down, "zt": d.zt, "dt": d.dt, "zb": d.zb, "max_streak": d.max_streak, "turnover": d.turnover}
                 for d in s.scalars(select(MarketDay).where(MarketDay.day >= today_cn() - timedelta(days=365 * 3)).order_by(MarketDay.day))]
    return environment(series, mood_days, settings_payload(s, user))


def market_env_cached(s: Session, user: User) -> dict:
    """market_env_payload, kept for a few minutes (it changes once a day; settings changes clear it)."""
    import time as _time

    hit = _env_cache.get("env")
    if hit and _time.monotonic() - hit[0] < 300:
        return hit[1]
    env = market_env_payload(s, user)
    _env_cache["env"] = (_time.monotonic(), env)
    return env


# ---------------------------------------------------------------- intel (fast news, mentions, flows)
# Facts only: what was reported, how often shares and boards came up, where money moved. Nothing here
# ranks anything as worth buying (AGENTS.md, product boundary).

NEWS_KEEP_DAYS = 30
NEWS_BACKFILL_PAGES = 8  # an empty store first loads ~800 items, about a week


def _news_dict(n) -> dict:
    return {"id": n.id, "at": n.at, "title": n.title, "body": n.body, "stocks": [c for c in n.stocks.split(",") if c],
            "boards": [c for c in n.boards.split(",") if c], "source": n.source}


def refresh_news(s: Session) -> list[dict]:
    """Save new fast-news items and the names of shares and boards they tag; returns the new items, oldest
    first. Background jobs only."""
    from .models import NewsItem

    p = get_provider()
    empty = s.scalar(select(NewsItem.id).limit(1)) is None
    got = p.news(NEWS_BACKFILL_PAGES if empty else 1)
    if not got:
        return []
    have = set(s.scalars(select(NewsItem.id).where(NewsItem.id.in_([g["id"] for g in got]))))
    new = []
    for g in got:
        if g["id"] in have or not g["at"]:
            continue
        try:
            at = datetime.strptime(g["at"][:19], "%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
        have.add(g["id"])
        s.add(NewsItem(id=g["id"], at=at, title=g["title"][:256], body=g["body"], stocks=",".join(g["stocks"])[:256],
                       boards=",".join(g["boards"])[:256], source=g["source"]))
        new.append({**g, "at": at})
    s.execute(delete(NewsItem).where(NewsItem.at < now_cn().replace(tzinfo=None) - timedelta(days=NEWS_KEEP_DAYS)))
    # boards tagged before names were learnt for every kind come along too (once; then they are known)
    week = [n.boards for n in s.scalars(select(NewsItem).where(NewsItem.at >= now_cn().replace(tzinfo=None) - timedelta(days=7)))]
    boards = {c for g in new for c in g["boards"]} | {c for b in week for c in b.split(",") if c}
    _learn_names(s, {c for g in new for c in g["stocks"]}, boards)
    s.flush()
    return sorted(new, key=lambda g: g["at"])


def _learn_names(s: Session, codes: set[str], boards: set[str] = frozenset()) -> None:
    """Names for the share and board codes the news tagged, kept in security_names (asked once per code).
    Boards cover every kind the site tags (region, style, …), not only the lists the market page shows."""
    want = codes | set(boards)
    known = set(s.scalars(select(SecurityName.code).where(SecurityName.code.in_(want)))) if want else set()
    p = get_provider()
    missing = sorted(codes - known)
    if missing:
        for code, q in p.quotes(missing).items():
            if q.get("name"):
                s.add(SecurityName(code=code, name=q["name"]))
    missing_boards = sorted(set(boards) - known)
    if missing_boards:
        for code, name in p.board_names(missing_boards).items():
            s.add(SecurityName(code=code, name=name))


def _board_names(s: Session, p) -> dict[str, str]:
    """Board code → name: the live board lists, then the names learnt from news tags."""
    names = {n.code: n.name for n in s.scalars(select(SecurityName).where(SecurityName.code.like("BK%")))}
    names.update({b["code"]: b["name"] for lv in ("l1", "l2", "concept") for b in p.boards(lv)})
    return names


def held_names(s: Session, user: User) -> dict[str, str]:
    """Codes the user holds now, with names."""
    ctx = build_context(s, user, lookback_days=5)
    return {p["code"]: p["name"] for p in positions_payload(ctx, s, user)["positions"]}


def news_payload(s: Session, user: User, before: str | None = None, query: str = "", held_only: bool = False, limit: int = 60) -> dict:
    """The fast-news timeline, newest first; `before` (an item's time) pages back. Items tagging a share the
    user holds carry it in `held`."""
    from .models import NewsItem

    held = held_names(s, user)
    q = select(NewsItem).order_by(NewsItem.at.desc())
    if before:
        q = q.where(NewsItem.at < datetime.fromisoformat(before))
    if query:
        q = q.where(NewsItem.title.contains(query) | NewsItem.body.contains(query))
    if held_only:
        if not held:
            return {"items": [], "held": held}
        q = q.where(or_(*[NewsItem.stocks.contains(c) for c in held]))
    names = {n.code: n.name for n in s.scalars(select(SecurityName))}
    boards = _board_names(s, get_provider())
    items = []
    for n in s.scalars(q.limit(limit)):
        d = _news_dict(n)
        items.append({**d, "at": n.at.isoformat(sep=" ", timespec="minutes"),
                      "stocks": [{"code": c, "name": names.get(c, c), "held": c in held} for c in d["stocks"]],
                      "boards": [{"code": c, "name": boards.get(c, c)} for c in d["boards"]]})
    return {"items": items, "held": sorted(held)}


def heat_payload(s: Session, user: User, days: int = 1) -> dict:
    """Shares and boards by how many fast-news items mentioned them (engine/intel.mention_heat)."""
    from .engine.intel import mention_heat
    from .models import NewsItem

    now = now_cn().replace(tzinfo=None)
    span = max(days, 7) * 2
    items = [_news_dict(n) for n in s.scalars(select(NewsItem).where(NewsItem.at >= now - timedelta(days=span)))]
    held = held_names(s, user)
    names = {n.code: n.name for n in s.scalars(select(SecurityName))}
    boards = _board_names(s, get_provider())
    stocks = [{**h, "name": names.get(h["code"], h["code"]), "held": h["code"] in held} for h in mention_heat(items, now, "stocks", days)]
    bks = [{**h, "name": boards.get(h["code"], h["code"])} for h in mention_heat(items, now, "boards", days)]
    return {"days": days, "items": len([i for i in items if i["at"] >= now - timedelta(days=days)]), "stocks": stocks, "boards": bks}


# Today's intraday moves (盘口异动), kept in memory: the site keeps the whole day, so a restart reloads it.
_moves: dict = {"day": None, "items": [], "seen": set()}
_moves_lock = threading.Lock()
MOVES_BACKFILL_PAGES = 15  # 1,000 moves a page; a busy day has about 10,000


def refresh_moves(day: date) -> tuple[list[dict], bool]:
    """Fetch the moves of trading day `day` since the last call (the whole day on the first call); returns
    the new ones, oldest first, and whether this was that first, catching-up call. Background jobs only."""
    with _moves_lock:
        if _moves["day"] != day:
            _moves.update(day=day, items=[], seen=set())
        catching_up = not _moves["items"]
        got = get_provider().moves(MOVES_BACKFILL_PAGES if catching_up else 1)
        new = []
        for m in got:
            key = (m["time"], m["code"], m["kind"])
            if key not in _moves["seen"]:
                _moves["seen"].add(key)
                new.append(m)
        if new:
            _moves["items"] = sorted(new + _moves["items"], key=lambda m: m["time"], reverse=True)[:30_000]
        return new[::-1], catching_up


def moves_payload(s: Session, user: User, held_only: bool = True, limit: int = 120) -> dict:
    from .market.sources import MOVE_TYPES

    held = held_names(s, user)
    with _moves_lock:
        items = [m for m in _moves["items"] if not held_only or m["code"] in held][:limit]
        day = _moves["day"]
    return {"day": day.isoformat() if day else None, "items": [{**m, "label": MOVE_TYPES.get(m["kind"], ""), "held": m["code"] in held} for m in items]}


def billboard_payload(s: Session, user: User) -> dict:
    """The latest dragon-tiger list (published in the evening): today's once it is out, else the day before."""
    p = get_provider()
    held = held_names(s, user)
    for day in reversed(trading_days(s, today_cn() - timedelta(days=10), today_cn())[-2:]):
        rows = p.billboard(day)
        if rows:
            return {"day": day.isoformat(), "items": [{**r, "held": r["code"] in held} for r in rows]}
    return {"day": None, "items": []}


def keyword_counts(s: Session, user: User) -> list[dict]:
    """How many news items each of the user's keywords appeared in over 24 hours and 7 days."""
    from .models import AlertRule as Rule
    from .models import NewsItem

    now = now_cn().replace(tzinfo=None)
    out = []
    for r in s.scalars(select(Rule).where(Rule.user_id == user.id, Rule.kind == "NEWS_KEYWORD").order_by(Rule.id)):
        hit = or_(NewsItem.title.contains(r.note), NewsItem.body.contains(r.note))
        count = lambda days: s.scalar(select(func.count()).select_from(NewsItem).where(hit, NewsItem.at >= now - timedelta(days=days)))
        out.append({"id": r.id, "word": r.note, "enabled": r.enabled, "day": count(1), "week": count(7)})
    return out


CROWD_DAYS = 60  # "about three months" of trading days for the board's run
CROWD_LIST_DAYS = 5  # institutions' recent selling on the list


def crowding_payload(s: Session, user: User, code: str) -> dict:
    """The user's crowding rule (rule 6) for one share: its board's run over ~3 months, where its financing
    balance sits in the last year, and whether institutions sold it on the list lately. Facts and the
    user's own lines; a reminder, not a verdict."""
    from .engine.env import percentile_of_last

    cfg = settings_payload(s, user)
    p = get_provider()
    industry = p.industries([code]).get(code)
    board = next((b for b in p.boards("l2") if b["name"] == industry), None) if industry else None
    gain = None
    if board:
        hist = p.board_history(board["code"], CROWD_DAYS + 2)[-CROWD_DAYS:]
        if len(hist) >= CROWD_DAYS // 2:
            gain = 1.0
            for _, pct in hist:
                gain *= 1 + pct
            gain -= 1
    margin = p.stock_margin(code)
    mp = percentile_of_last([margin[d] for d in sorted(margin)[-250:]]) if margin else None
    recent = trading_days(s, today_cn() - timedelta(days=14), today_cn())[-CROWD_LIST_DAYS:]
    org = [(d, v) for d, v in p.org_trades(code) if recent and d >= recent[0]]
    org_net = sum(v for _, v in org) if org else 0.0
    checks = [
        {"key": "board_gain", "value": gain, "line": cfg["crowd_board_gain"], "hit": gain is not None and gain > cfg["crowd_board_gain"],
         "known": gain is not None, "board": industry},
        {"key": "margin_pct", "value": mp, "line": cfg["crowd_margin_pct"], "hit": mp is not None and mp > cfg["crowd_margin_pct"], "known": mp is not None},
        {"key": "org_sell", "value": org_net if org else None, "days": len(org), "hit": org_net < 0, "known": True},
    ]
    return {"code": code, "checks": checks, "hit": any(c["hit"] for c in checks)}


FLOW_CURVES = 6  # boards with a minute curve on each side (most in, most out)


def flows_payload(s: Session, user: User, level: str = "l2") -> dict:
    """Net inflow by board: today with minute curves for the ends, and 5 / 10-day totals (from the site, else
    summed from the days this app saved). The boards the user's holdings sit in are marked."""
    p = get_provider()
    rows = [b for b in p.boards(level) if b.get("inflow") is not None]
    source = rows[0].get("source") if rows else None
    day = market_day(s)
    if day == now_cn().date() and now_cn().time() < time(9, 30):  # before the open the sites still show the last session
        day = (trading_days(s, day - timedelta(days=14), day - timedelta(days=1)) or [day])[-1]
    recorded = _fill_flow_totals(s, level, day, rows)
    # holdings carry Eastmoney second-level industry tags, so only that level from that site can mark them
    held_boards = set(p.industries(list(held_names(s, user))).values()) if level == "l2" and source == "东方财富" else set()
    by_today = sorted(rows, key=lambda b: b["inflow"], reverse=True)
    ends = by_today[:FLOW_CURVES] + [b for b in by_today[-FLOW_CURVES:] if b not in by_today[:FLOW_CURVES]]
    pick = lambda b: {"code": b["code"], "name": b["name"], "pct": b["pct"], "inflow": b["inflow"], "inflow5": b.get("inflow5"),
                      "inflow10": b.get("inflow10"), "held": b["name"] in held_boards}

    def top(key, rev):
        have = [b for b in rows if b.get(key) is not None]
        return [pick(b) for b in sorted(have, key=lambda b: b[key], reverse=rev)[:10]]

    return {
        "level": level,
        "source": source,
        "recorded_days": recorded,
        # minute curves exist only for Eastmoney boards
        "curves": [{**pick(b), "minutes": p.board_flow(b["code"])} for b in ends if b["code"].startswith("BK")],
        "today": {"in": top("inflow", True), "out": top("inflow", False)},
        "days5": {"in": top("inflow5", True), "out": top("inflow5", False)},
        "days10": {"in": top("inflow10", True), "out": top("inflow10", False)},
    }


def _fill_flow_totals(s: Session, level: str, day: date, rows: list[dict]) -> int:
    """Fill inflow5 / inflow10 the site did not send from saved days (today's live figure stands for today).
    A total needs every one of its days. Returns how many of the last 10 trading days are saved or live."""
    days = trading_days(s, day - timedelta(days=25), day)[-10:]
    if not days or not rows:
        return 0
    saved: dict[str, dict[date, float]] = defaultdict(dict)
    for r in s.scalars(select(BoardFlowDay).where(BoardFlowDay.level == level, BoardFlowDay.day.in_(days))):
        saved[r.code][r.day] = r.inflow
    have_days = {d for per in saved.values() for d in per} | {day}
    for b in rows:
        per = {**saved.get(b["code"], {}), day: b["inflow"]}
        for key, n in (("inflow5", 5), ("inflow10", 10)):
            span = days[-n:]
            if b.get(key) is None and len(span) == n and all(d in per for d in span):
                b[key] = sum(per[d] for d in span)
    return sum(d in have_days for d in days)


def save_board_flows(s: Session, day: date) -> int:
    """Save each level's final inflow for `day`, once, after the close: what _fill_flow_totals sums."""
    if day > now_cn().date() or (day == now_cn().date() and now_cn().time() < time(15, 5)):
        return 0
    p = get_provider()
    n = 0
    for level in ("l1", "l2", "concept"):
        if s.scalar(select(func.count()).select_from(BoardFlowDay).where(BoardFlowDay.level == level, BoardFlowDay.day == day)):
            continue
        rows = [b for b in p.boards(level) if b.get("inflow") is not None]
        for b in rows:
            s.add(BoardFlowDay(day=day, code=b["code"], level=level, inflow=b["inflow"]))
        n += len(rows)
    return n


def _repair_mood_days(s: Session, p, day: date) -> tuple[int, int]:
    """Re-check the saved days before `day` against what the sites keep: limit counts from the dated pools,
    两市成交额 from the composites' daily bars (two requests cover all days; missing days are filled in).
    Returns (days corrected, turnover days filled). A day whose turnover was wrong (saved
    mid-session or from a stale answer) loses its up / down counts too, which were saved with it and have
    no history source to re-check against. Two days with the very same turnover are a stale copy as well."""
    past = trading_days(s, day - timedelta(days=MOOD_DAYS * 2), day - timedelta(days=1))[-MOOD_DAYS:]
    rows = {r.day: r for r in s.scalars(select(MarketDay).where(MarketDay.day.in_(past)))} if past else {}
    fixed = filled = 0

    def forget(r: MarketDay) -> None:
        nonlocal fixed
        r.turnover = r.up = r.down = r.flat = None
        fixed += 1

    for a, b in pairwise(past):
        if a in rows and b in rows and rows[b].turnover is not None and rows[a].turnover == rows[b].turnover:
            forget(rows[b])
    bars = p.turnover_history(past[0], past[-1]) if past else {}
    for d, amount in bars.items():
        if d not in past:
            continue
        r = rows.get(d)
        if r is None:
            r = rows[d] = MarketDay(day=d)
            s.add(r)
        if r.turnover is None:
            r.turnover = amount
            filled += 1
        elif abs(r.turnover / amount - 1) > 0.005:
            forget(r)
            r.turnover = amount
    for d in past[-10:]:  # the last two weeks' limit pools, which a mid-session save may have cut short
        zt_d = p.limit_pool("zt", d)
        r = rows.get(d)
        if not zt_d or r is None:
            continue
        lim = mood.limit_summary(zt_d, p.limit_pool("dt", d), p.limit_pool("zb", d))
        if (r.zt, r.dt, r.zb, r.max_streak) != (lim["zt"], lim["dt"], lim["zb"], lim["max_streak"]):
            r.zt, r.dt, r.zb, r.max_streak = lim["zt"], lim["dt"], lim["zb"], lim["max_streak"]
            fixed += 1
    return fixed, filled


def _save_board_day(s: Session, day: date, boards: list[dict], level: str) -> None:
    have = {b.code: b for b in s.scalars(select(BoardDay).where(BoardDay.day == day, BoardDay.level == level))}
    for b in boards:
        row = have.get(b["code"])
        if row:
            row.pct, row.name = b["pct"], b["name"]
        else:
            s.add(BoardDay(day=day, code=b["code"], name=b["name"], level=level, pct=b["pct"]))


DAY_CLOSED_AT = time(15, 5)  # a trading day's figures are final from here; before it they are still moving


def day_closed(day: date) -> bool:
    now = now_cn()
    return day < now.date() or now.time() >= DAY_CLOSED_AT


_repaired_on: date | None = None  # the market day whose past weeks were last re-checked


def snapshot_market(s: Session) -> dict:
    """Save a trading day's mood and first-level board changes once it has closed, then fill in and re-check
    what the sites still have for the past few weeks. Nothing is saved for a day still trading: a value kept
    from mid-session (the computer slept, the app stopped) would stay as the day's figure for good. The page
    shows today's live values next to the saved days instead."""
    global _repaired_on
    p = get_provider()
    day = market_day(s)
    saved = {"day": day.isoformat(), "mood": False, "boards": 0, "backfill_days": 0, "backfill_boards": 0, "repaired": 0}
    l1 = p.boards("l1")
    if day_closed(day):
        idx = p.indices()
        # the answer must be about this day: before the open, or from the copy kept on disk, it is the last one's
        fresh = idx.get("day") == day.isoformat() and not _saved_at(p, "indices")
        zt = p.limit_pool("zt", day)
        row = s.get(MarketDay, day) or MarketDay(day=day)
        if fresh and idx.get("breadth"):
            row.up, row.down, row.flat = idx["breadth"]["up"], idx["breadth"]["down"], idx["breadth"]["flat"]
        if fresh and idx.get("turnover"):
            row.turnover = idx["turnover"]
        if zt:
            lim = mood.limit_summary(zt, p.limit_pool("dt", day), p.limit_pool("zb", day))
            row.zt, row.dt, row.zb, row.max_streak = lim["zt"], lim["dt"], lim["zb"], lim["max_streak"]
        if fresh or zt:
            s.merge(row)
            saved["mood"] = True
        if l1 and not _saved_at(p, "boards:l1:None:False"):
            _save_board_day(s, day, l1, "l1")
            saved["boards"] = len(l1)
        saved["board_flows"] = save_board_flows(s, day)
        s.flush()

    # Limit counts for past days the app did not see live (the site keeps a few weeks).
    past = [d for d in trading_days(s, day - timedelta(days=MOOD_DAYS * 2), day - timedelta(days=1))][-MOOD_DAYS:]
    known = set(s.scalars(select(MarketDay.day).where(MarketDay.day.in_(past), MarketDay.zt.is_not(None)))) if past else set()
    for d in reversed([d for d in past if d not in known]):
        zt_d = p.limit_pool("zt", d)
        if not zt_d:
            break  # older than the site keeps
        lim = mood.limit_summary(zt_d, p.limit_pool("dt", d), p.limit_pool("zb", d))
        old = s.get(MarketDay, d) or MarketDay(day=d)
        old.zt, old.dt, old.zb, old.max_streak = lim["zt"], lim["dt"], lim["zb"], lim["max_streak"]
        s.merge(old)
        saved["backfill_days"] += 1

    # Past days (all closed): fill in and re-check turnover, re-check limit counts. Once per market day.
    if _repaired_on != day:
        fixed, filled = _repair_mood_days(s, p, day)
        saved["repaired"] = fixed
        if filled:
            saved["backfill_turnover"] = filled
        _repaired_on = day
        s.flush()

    # Board history for the rotation matrix, once: one request per first-level board.
    have_days = s.scalar(select(func.count(func.distinct(BoardDay.day))).where(BoardDay.level == "l1")) or 0
    if l1 and have_days < ROTATION_DAYS:
        for b in l1:
            hist = p.board_history(b["code"], ROTATION_DAYS + 2)
            for d, pct in hist:
                if d < day:
                    _save_board_day(s, d, [{"code": b["code"], "name": b["name"], "pct": pct}], "l1")
            saved["backfill_boards"] += bool(hist)
    return saved


def stock_payload(ctx: dict, s: Session, user: User, code: str, days: int = 180) -> dict:
    """One holding in focus: its closes, the user's own fills on it, and the current average cost."""
    book: PriceBook = ctx["book"]
    end = ctx["today"]
    start = end - timedelta(days=days)
    book.load({code}, start, end)
    closes = sorted((d, c) for d, c in book.cache.get(code, {}).items() if start <= d <= end)
    events = [e for e in load_events(s, user) if e["code"] == code and e["kind"] in ("BUY", "SELL")]
    fills = [
        {"date": e["trade_date"].isoformat(), "side": "buy" if e["kind"] == "BUY" else "sell", "price": e["price"], "qty": e["qty"]}
        for e in events
        if e["trade_date"] >= start and e["price"]
    ]
    h = ctx["state"].holdings.get(code)
    name = h.name if h else (events[-1]["name"] if events else None)
    return {
        "code": code,
        "name": name or code,
        "avg_cost": round(h.avg_cost, 4) if h else None,
        "qty": h.qty if h else 0,
        "closes": [{"date": d.isoformat(), "close": c} for d, c in closes],
        "fills": fills,
    }


# ---------------------------------------------------------------- archive

AFTER_SELL_DAYS = 10  # trading days watched after a round is closed ("did I sell too early?")


def first_trade_day(s: Session, user: User) -> date | None:
    return s.scalar(select(func.min(Trade.trade_date)).where(Trade.user_id == user.id))


def _traded_codes(events: list[dict]) -> dict[str, date]:
    """Every stock ever bought or sold, with the day it was first traded."""
    first: dict[str, date] = {}
    for e in events:
        if e["kind"] in ("BUY", "SELL") and e["code"] and not e["code"].startswith("N:"):
            first.setdefault(e["code"], e["trade_date"])
    return first


def backfill_history(s: Session, user: User) -> int:
    """Make sure every stock ever traded has closes from a little before its first trade until today.

    Runs in the background refresh only. Returns how many bars were added.
    """
    added = 0
    traded = _traded_codes(load_events(s, user))
    if traded:  # the benchmark too, so comparisons reach back as far as the trades do
        traded.setdefault(get_settings().benchmark_code, min(traded.values()))
    for code, first in sorted(traded.items()):
        have = {b.bar_date: b.close for b in s.scalars(select(PriceBar).where(PriceBar.code == code))}
        before = len(have)
        _ensure_bars(s, code, first - timedelta(days=40), today_cn(), have, retry_after=86400)
        added += len(have) - before
    return added


def _closes_between(s: Session, code: str, start: date, end: date) -> list[tuple[date, float]]:
    return list(s.execute(select(PriceBar.bar_date, PriceBar.close).where(PriceBar.code == code, PriceBar.bar_date >= start, PriceBar.bar_date <= end).order_by(PriceBar.bar_date)).all())


def _last_price(book: "PriceBook", code: str) -> float | None:
    if code in book.live:
        return book.live[code]
    have = book.cache.get(code)
    return have[max(have)] if have else None


def archive_payload(ctx: dict, s: Session, user: User) -> dict:
    """Every round ever traded (open to clear), newest first, plus a per-stock roll-up."""
    state, book, today = ctx["state"], ctx["book"], ctx["today"]
    after: dict[str, list[tuple[date, float]]] = {}
    for c in state.campaigns:
        if c.closed and c.code not in after and not c.code.startswith("N:"):
            first_close = min(x.closed for x in state.campaigns if x.code == c.code and x.closed)
            after[c.code] = _closes_between(s, c.code, first_close, today)

    tags = review.round_tags(tagged_fills(s, user, state))
    rounds = []
    for i, c in enumerate(state.campaigns):
        h = state.holdings.get(c.code) if c.closed is None else None
        price = _last_price(book, c.code) if h else None
        unreal = (price - h.avg_cost) * h.qty if h and price else 0.0
        pnl = c.realized + unreal
        moves = None
        if c.closed and c.last_sell_price:
            nxt = [v for d, v in after.get(c.code, []) if d > c.closed][:AFTER_SELL_DAYS]
            if len(nxt) >= 3:
                moves = {"max": round(max(nxt) / c.last_sell_price - 1, 4), "end": round(nxt[-1] / c.last_sell_price - 1, 4), "days": len(nxt)}
        rounds.append({
            "id": f"{c.code}:{c.opened.isoformat()}",
            "code": c.code,
            "name": c.name or c.code,
            "opened": c.opened.isoformat(),
            "closed": c.closed.isoformat() if c.closed else None,
            "hold_days": ((c.closed or today) - c.opened).days,
            "buys": c.buys,
            "sells": c.sells,
            "peak_cost": round(c.peak_cost, 2),
            "pnl": round(pnl, 2),
            "ret": round(pnl / c.peak_cost, 4) if c.peak_cost else None,
            "tags": tags.get(i, {}),
            "after_sell": moves,
        })
    rounds.reverse()

    closed = [r for r in rounds if r["closed"]]
    stocks: dict[str, dict] = {}
    for r in rounds:
        st = stocks.setdefault(r["code"], {"code": r["code"], "name": r["name"], "rounds": 0, "wins": 0, "pnl": 0.0, "holding": False, "first": r["opened"], "last": r["closed"] or today.isoformat()})
        st["rounds"] += 1
        st["wins"] += bool(r["closed"] and r["pnl"] > 0)
        st["pnl"] = round(st["pnl"] + r["pnl"], 2)
        st["holding"] |= r["closed"] is None
        st["first"] = min(st["first"], r["opened"])
        st["last"] = max(st["last"], r["closed"] or today.isoformat())
    return {
        "summary": {
            "rounds": len(closed),
            "win_rate": round(sum(r["pnl"] > 0 for r in closed) / len(closed), 4) if closed else None,
            "realized": round(sum(r["pnl"] for r in closed), 2),
            "avg_hold_days": round(sum(r["hold_days"] for r in closed) / len(closed), 1) if closed else None,
            "since": state.campaigns[0].opened.isoformat() if state.campaigns else None,
            "interest_paid": interest_paid(ctx["events"]),  # margin interest, from broker statements
        },
        "rounds": rounds,
        "stocks": sorted(stocks.values(), key=lambda x: x["last"], reverse=True),
    }


def archive_stock(s: Session, user: User, code: str) -> dict:
    """One stock across all the rounds you traded it: closes from a month before the first buy to three
    months after the last sale (or today), every fill, and the average cost after each fill."""
    events = [e for e in load_events(s, user) if e["code"] == code and e["kind"] in ("BUY", "SELL")]
    if not events:
        return {"code": code, "name": code, "closes": [], "fills": [], "cost_steps": [], "rounds": [], "history_pending": False}
    state = replay(events)
    today = today_cn()
    start = events[0]["trade_date"] - timedelta(days=30)
    end = today if any(c.closed is None for c in state.campaigns) else min(today, max(c.closed for c in state.campaigns) + timedelta(days=90))
    closes = _closes_between(s, code, start, end)
    # the average cost after each fill is the cost the next fill saw before it (None once cleared)
    after = [(f.avg_cost_before if f.held_qty_before > 1e-9 else None) for f in state.fills[1:]]
    last = state.holdings.get(code)
    after.append(last.avg_cost if last else None)
    steps = [{"date": e["trade_date"].isoformat(), "avg_cost": round(a, 4) if a is not None else None} for e, a in zip(events, after)]
    return {
        "code": code,
        "name": events[-1]["name"] or code,
        "closes": [{"date": d.isoformat(), "close": v} for d, v in closes],
        "fills": [{"date": f["day"], "side": "buy" if f["side"] == "买入" else "sell", "price": f["price"], "qty": f["qty"], "tags": f["tags"]} for f in tagged_fills(s, user, state) if f["price"]],
        "cost_steps": steps,
        "rounds": [{"opened": c.opened.isoformat(), "closed": c.closed.isoformat() if c.closed else None, "pnl": round(c.realized, 2)} for c in state.campaigns],
        "history_pending": not closes,
    }


# ---------------------------------------------------------------- close-of-day review

def review_facts(s: Session, user: User, day: date) -> dict:
    """Everything the close-of-day review may talk about, as plain numbers and labels. Nothing else is
    given to the model, so it cannot quote what is not here."""
    from .models import AlertEvent

    ctx = build_context(s, user, lookback_days=400, live=False)
    days = ctx["days"]
    fills = []
    for f in tagged_fills(s, user, ctx["state"]):
        if f.pop("day") == day.isoformat():
            f.pop("round")
            fills.append({"seq": len(fills) + 1, **f})

    row = next((r for r in ctx["pnl"] if r["day"] == day), None)
    pnl = round(row["pnl"], 2) if row and row["pnl"] is not None else None
    pos = positions_payload(ctx, s, user)
    m = pos["margin"]
    contributions = []
    if days and days[-1] == day:
        contributions = sorted(({"name": p["name"], "pnl": round(p["day_pnl"], 2)} for p in pos["positions"] if p["day_pnl"]), key=lambda x: -x["pnl"])
    limits = settings_payload(s, user)
    net = m["net_asset"] or 0
    alerts = [a.message for a in s.scalars(select(AlertEvent).where(AlertEvent.user_id == user.id, AlertEvent.fired_on == day).order_by(AlertEvent.fired_at))]

    md = s.get(MarketDay, day)
    market = {"up": md.up, "down": md.down, "zt": md.zt, "dt": md.dt, "turnover": md.turnover} if md else {}
    held_boards = []
    if days and days[-1] == day:
        try:
            for h in market_boards(s, user)["holdings"]:
                if h["board"]:
                    held_boards.append({"name": h["name"], "pct": h["pct"], "industry": h["industry"], "board_pct": h["board"]["pct"]})
        except Exception:  # market data is optional for the review
            log.warning("boards unavailable for review", exc_info=True)

    lk = leaks_payload(ctx, s, user)
    traded = {f["code"] for f in fills}
    history: dict[str, dict] = {}
    for c in ctx["state"].campaigns:
        if c.code in traded and c.closed and c.closed < day:
            h = history.setdefault(c.name or c.code, {"rounds": 0, "wins": 0, "pnl": 0.0})
            h["rounds"] += 1
            h["wins"] += c.realized > 0
            h["pnl"] = round(h["pnl"] + c.realized, 2)
    return {
        "day": day.isoformat(),
        "pnl": pnl,
        "pnl_pct": round(pnl / (net - pnl), 4) if pnl is not None and net and net != pnl else None,
        "loss_limit": round(limits["daily_loss_pct"] * net, 2) if net > 0 else None,
        "net_asset": round(net, 2),
        "leverage": m.get("leverage"),
        "maintenance_ratio": m.get("maintenance_ratio"),
        "margin_warn": limits["margin_warn"],
        "fills": fills,
        "contributions": contributions,
        "alerts": alerts,
        "market": market,
        "held_boards": held_boards,
        "habits": {
            "add_to_loser_rate": lk["add_to_loser"].get("rate_of_all_buys"),
            "disposition": lk["disposition"].get("disposition"),
            "buy_after_loss_vs_win": lk["tilt"].get("ratio"),
        },
        "history": history,
    }


def _review_dict(r: DailyReview) -> dict:
    import json

    return {"day": r.day.isoformat(), "source": r.source, "model": r.model, "note": r.note, "created_at": cn(r.created_at).isoformat(timespec="seconds"),
            "text": r.text, "facts": json.loads(r.facts)}


def generate_review(s: Session, user: User, day: date, use_ai: bool = True) -> dict:
    """Write (or rewrite) the review for `day`. The model writes it when one is configured; its text is
    thrown away for the rule-based one if it reads as advice, fails, or is not configured."""
    import json

    from . import connections
    from .ai import llm

    facts = review_facts(s, user, day)
    text, source, model, note = review.rule_review(facts), "rules", "", ""
    cfg = connections.load(s, user).llm
    if use_ai and cfg.ready:
        try:
            ai = llm.complete(cfg, review.SYSTEM_PROMPT, "今天的事实（JSON）：\n" + json.dumps(facts, ensure_ascii=False, default=str))
            hits = review.advice_found(ai)
            if hits:
                note = "模型的回答里有像操作建议的话（" + "、".join(dict.fromkeys(hits)) + "），换成了按规则写的版本。"
            else:
                text, source, model = ai, "ai", cfg.model
        except llm.LLMError as exc:
            note = f"模型没写成（{exc}），这是按规则写的版本。"
    row = s.scalar(select(DailyReview).where(DailyReview.user_id == user.id, DailyReview.day == day))
    if not row:
        row = DailyReview(user_id=user.id, day=day, source=source, facts="{}", text="")
        s.add(row)
    row.source, row.model, row.note, row.text = source, model, note, text
    row.facts = json.dumps(facts, ensure_ascii=False, default=str)
    row.created_at = datetime.utcnow()
    s.flush()
    return _review_dict(row)


def reviews_list(s: Session, user: User, limit: int = 60) -> list[dict]:
    rows = s.scalars(select(DailyReview).where(DailyReview.user_id == user.id).order_by(DailyReview.day.desc()).limit(limit))
    return [{"day": r.day.isoformat(), "source": r.source} for r in rows]


def review_get(s: Session, user: User, day: date) -> dict | None:
    r = s.scalar(select(DailyReview).where(DailyReview.user_id == user.id, DailyReview.day == day))
    return _review_dict(r) if r else None


# ---------------------------------------------------------------- user settings

SETTING_DEFAULTS = {
    "margin_call": 1.3,
    "margin_rate": 0.0,  # yearly, 0 = not set
    # the user's own risk rules (conventional starting values, all editable on the settings page)
    "risk_per_trade": 0.01,  # a stop-out loses at most this share of net assets
    "cool_days": 20,  # trading days of cooling-off: no deposits, no averaging down, half the risk
    "dd_stop": 0.20,  # drawdown at which only reducing is allowed, until back above dd_cool
    "cap_single_weak": 0.15,  # ... when the market environment is weak
    "cap_total_weak": 0.50,  # total holdings / net assets when the market environment is weak
    # crowding (the user's rule 6): don't chase a share whose board rose this much over ~3 months, whose
    # financing balance sits this high in its last year, or that institutions sold on the list lately
    "crowd_board_gain": 1.0,
    "crowd_margin_pct": 0.9,
}
SETTING_RANGES = {
    "margin_rate": (0.0, 0.2, "融资年利率应在 0% 到 20% 之间"),
    "risk_per_trade": (0.001, 0.05, "单笔风险应在 0.1% 到 5% 之间"),
    "cool_days": (1, 120, "冷静期应在 1 到 120 个交易日之间"),
    "dd_stop": (0.05, 0.8, "只减不加回撤线应在 5% 到 80% 之间"),
    "cap_single_weak": (0.02, 1.0, "弱势单只上限应在 2% 到 100% 之间"),
    "cap_total_weak": (0.05, 2.0, "弱势总仓位上限应在 5% 到 200% 之间"),
    "crowd_board_gain": (0.1, 5.0, "板块涨幅线应在 10% 到 500% 之间"),
    "crowd_margin_pct": (0.5, 1.0, "融资余额分位线应在 50% 到 100% 之间"),
}
# Settings that are the same number as a push rule: one value, editable on the settings page or the alerts page.
# cap_single (most of net assets in one stock) is the single-stock push line; in a weak market the
# smaller cap_single_weak applies to plans instead.
# dd_cool (drawdown that starts the cooling-off period) is the DRAWDOWN_TIER push rule; switching that rule
# off switches the cooling-off reminders off (banner, halved risk).
LINKED_RULES = {"daily_loss_pct": ("DAILY_DRAWDOWN_MAX", 0.02), "margin_warn": ("MAINT_RATIO_MIN", 1.5), "cap_single": ("POSITION_SHARE_MAX", 0.40),
                "dd_cool": ("DRAWDOWN_TIER", 0.10)}
# How gains and losses are coloured: "cn" = red up / green down (A-share), "intl" = green up / red down.
COLOR_CONVENTIONS = ("cn", "intl")


def _rule(s: Session, user: User, kind: str):
    from .models import AlertRule

    return s.scalar(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.kind == kind).order_by(AlertRule.id))


def merge_margin_warn(s: Session, user: User) -> None:
    """The margin warning line used to be a setting of its own next to the maintenance-ratio push rule.
    They are one number now, kept on the rule: a rule the user had moved keeps its value; an untouched
    one (the old 200% default) takes the setting's value, or the 150% default. A deleted rule comes back
    switched off, holding the setting's value. Runs once, at startup."""
    from .models import AlertRule, UserSetting

    def setting(key: str):
        return s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == key))

    if setting("migrated_margin_warn"):
        return
    row = setting("margin_warn")
    val = float(row.value) if row else LINKED_RULES["margin_warn"][1]
    rule = _rule(s, user, "MAINT_RATIO_MIN")
    if rule is None and row:
        s.add(AlertRule(user_id=user.id, kind="MAINT_RATIO_MIN", code="", threshold=val, note=f"维持担保比例不低于 {val:.0%}", enabled=False))
    elif rule is not None and rule.threshold == 2.0 and rule.note == "维持担保比例不低于 200%":
        rule.threshold = val
        rule.note = f"维持担保比例不低于 {val:.0%}"
    if row:
        s.delete(row)
    s.add(UserSetting(user_id=user.id, key="migrated_margin_warn", value="1"))
    s.flush()


def settings_payload(s: Session, user: User) -> dict:
    """Limits the desk draws with. The daily loss limit and the margin warning line are the same numbers
    the push rules use (LINKED_RULES)."""
    from .alerts.rules import ensure_default_rules
    from .models import UserSetting

    ensure_default_rules(s, user)
    out: dict = dict(SETTING_DEFAULTS)
    for row in s.scalars(select(UserSetting).where(UserSetting.user_id == user.id)):
        if row.key in SETTING_DEFAULTS:
            out[row.key] = float(row.value)
    conv = s.scalar(select(UserSetting.value).where(UserSetting.user_id == user.id, UserSetting.key == "color_convention"))
    out["color_convention"] = conv if conv in COLOR_CONVENTIONS else "cn"
    for key, (kind, default) in LINKED_RULES.items():
        rule = _rule(s, user, kind)
        out[key] = rule.threshold if rule else default
    out["daily_loss_enabled"] = bool((r := _rule(s, user, "DAILY_DRAWDOWN_MAX")) and r.enabled)
    return out


def update_settings(s: Session, user: User, patch: dict) -> dict:
    from .models import AlertRule, UserSetting

    for key in ("margin_warn", "margin_call"):
        if patch.get(key) is not None and not 1.0 < float(patch[key]) < 5.0:
            raise ValueError(f"{key} 应在 100% 到 500% 之间")
    for key, (lo, hi, err) in SETTING_RANGES.items():
        if patch.get(key) is not None and not lo <= float(patch[key]) <= hi:
            raise ValueError(err)
    if patch.get("cap_single") is not None and not 0.02 <= float(patch["cap_single"]) <= 1.0:
        raise ValueError("单只上限应在 2% 到 100% 之间")
    if patch.get("dd_cool") is not None and not 0.02 <= float(patch["dd_cool"]) <= 0.5:
        raise ValueError("冷静期回撤线应在 2% 到 50% 之间")
    if patch.get("dd_cool") is not None or patch.get("dd_stop") is not None:
        now = settings_payload(s, user)
        if float(patch.get("dd_stop") or now["dd_stop"]) <= float(patch.get("dd_cool") or now["dd_cool"]):
            raise ValueError("只减不加的回撤线要比冷静期的大")
    for key in SETTING_DEFAULTS:
        if patch.get(key) is None:
            continue
        val = float(patch[key])
        row = s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == key))
        if row:
            row.value = str(val)
        else:
            s.add(UserSetting(user_id=user.id, key=key, value=str(val)))
    if patch.get("color_convention") is not None:
        conv = patch["color_convention"]
        if conv not in COLOR_CONVENTIONS:
            raise ValueError("涨跌颜色只能是 cn（红涨绿跌）或 intl（绿涨红跌）")
        row = s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == "color_convention"))
        if row:
            row.value = conv
        else:
            s.add(UserSetting(user_id=user.id, key="color_convention", value=conv))
    def linked(key: str) -> "AlertRule":
        kind, default = LINKED_RULES[key]
        rule = _rule(s, user, kind)
        if not rule:
            rule = AlertRule(user_id=user.id, kind=kind, code="", threshold=default, note="")
            s.add(rule)
        return rule

    if patch.get("margin_warn") is not None:
        rule = linked("margin_warn")
        rule.threshold = float(patch["margin_warn"])
        rule.note = f"维持担保比例不低于 {rule.threshold:.0%}"
    if patch.get("dd_cool") is not None:
        rule = linked("dd_cool")
        rule.threshold = float(patch["dd_cool"])
        rule.note = f"净资产距高点回撤 {rule.threshold:.0%} 进入冷静期"
    if patch.get("cap_single") is not None:
        rule = linked("cap_single")
        rule.threshold = float(patch["cap_single"])
        rule.note = f"单只股票不超过净资产 {rule.threshold:.0%}"
    if patch.get("daily_loss_pct") is not None or patch.get("daily_loss_enabled") is not None:
        rule = linked("daily_loss_pct")
        if patch.get("daily_loss_pct") is not None:
            pct = float(patch["daily_loss_pct"])
            if not 0.001 <= pct <= 0.2:
                raise ValueError("日亏损上限应在净资产的 0.1% 到 20% 之间")
            rule.threshold = pct
            rule.note = f"当日亏损不超过净资产 {pct:.1%}"
        if patch.get("daily_loss_enabled") is not None:
            rule.enabled = bool(patch["daily_loss_enabled"])
    s.flush()
    _env_cache.clear()  # the environment card shows the caps from these settings
    return settings_payload(s, user)
