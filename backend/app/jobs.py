"""Background jobs: inbox scan, intraday alert checks, after-close price update, weekly report."""
from __future__ import annotations

import logging
import shutil
import threading
from datetime import time, timedelta

from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import select

from . import services
from . import connections
from .alerts.notifier import push
from .alerts.rules import evaluate, move_alerts, news_alerts
from .config import get_settings
from .db import session_scope
from .importers import parse_bridge_snapshot, parse_broker_export
from .models import NewsItem
from .market.provider import get_provider
from .clock import CN, now_cn, review_time

log = logging.getLogger(__name__)


def scan_inbox() -> dict:
    """Import every new file in the inbox folder, then move it to inbox/processed."""
    st = get_settings()
    inbox = st.inbox_dir
    inbox.mkdir(parents=True, exist_ok=True)
    done = inbox / "processed"
    done.mkdir(exist_ok=True)
    report = {}
    with session_scope() as s:
        user = services.get_user(s)
        for f in sorted(p for p in inbox.iterdir() if p.is_file()):
            try:
                if f.suffix.lower() == ".json":
                    rows, meta = parse_bridge_snapshot(f)
                    report[f.name] = services.import_rows(s, user, rows)
                    if meta.get("total_asset"):
                        services.save_snapshot(s, user, {**meta, "source": "bridge"})
                elif f.suffix.lower() in (".xls", ".csv", ".txt", ".tsv"):
                    report[f.name] = services.import_rows(s, user, parse_broker_export(f))
                else:
                    continue
                shutil.move(str(f), done / f"{now_cn():%Y%m%d%H%M%S}-{f.name}")
            except Exception as exc:
                log.exception("import failed for %s", f)
                report[f.name] = {"error": str(exc)}
        services.resolve_missing_codes(s, user)
    return report


_refresh_lock = threading.Lock()
refresh_state: dict = {"running": False, "last_done": None}


def refresh_prices(lookback_days: int = 400) -> bool:
    """The only place that downloads daily closes. Pages read what this has cached.

    Runs after imports, on startup, every half hour and after the close. Concurrent calls are skipped,
    so a slow data site never piles up work.
    """
    if not _refresh_lock.acquire(blocking=False):
        return False
    refresh_state["running"] = True
    try:
        with session_scope() as s:
            user = services.get_user(s)
            services.recheck_recent_bars(s)  # once per day: fix closes saved before their day was over
            services.build_context(s, user, lookback_days=lookback_days, live=False, fetch=True)
            services.backfill_history(s, user)  # the archive needs every stock ever traded
        with session_scope() as s:
            try:
                services.refresh_env(s)  # market environment series (rule 4), at most every few hours each
            except Exception:  # the environment card is optional; prices are not
                log.exception("environment refresh failed")
        refresh_state["last_done"] = now_cn().isoformat(timespec="seconds")
        return True
    except Exception:
        log.exception("price refresh failed")
        return False
    finally:
        refresh_state["running"] = False
        _refresh_lock.release()


def refresh_prices_soon() -> None:
    threading.Thread(target=refresh_prices, name="price-refresh", daemon=True).start()


def check_alerts(force: bool = False) -> list[str]:
    now = now_cn()
    if not force and not services.in_trading_hours(now):
        return []
    with session_scope() as s:
        user = services.get_user(s)
        ctx = services.build_context(s, user, lookback_days=10)
        pos = services.positions_payload(ctx, s, user)
        codes = [p["code"] for p in pos["positions"]]
        from sqlalchemy import select

        from .models import AlertRule

        codes += [r.code for r in s.scalars(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.code != ""))]
        quotes = get_provider().quotes(sorted(set(codes)))
        today_pnl = ctx["pnl"][-1]["pnl"] if ctx["pnl"] and ctx["pnl"][-1]["pnl"] is not None else 0.0
        try:
            risk = services.risk_payload(s, user, services.market_env_cached(s, user))
        except Exception:  # the drawdown tier is one rule among several; the rest still run
            log.warning("drawdown tier unavailable for alerts", exc_info=True)
            risk = None
        return evaluate(s, user, pos, today_pnl, quotes, now.date(), risk=risk)


_market_lock = threading.Lock()


def refresh_market(force: bool = False) -> dict | None:
    """Save the market's mood and sector changes: every few minutes while the market is open, once after
    the close, and on startup (which also fills in the past few weeks)."""
    now = now_cn()
    if not force and not (now.weekday() < 5 and time(9, 26) <= now.time() <= time(15, 10)):
        return None
    if not _market_lock.acquire(blocking=False):
        return None
    try:
        with session_scope() as s:
            return services.snapshot_market(s)
    except Exception:
        log.exception("market snapshot failed")
        return None
    finally:
        _market_lock.release()


NEWS_EVERY_MINUTES = 2
_news_lock = threading.Lock()


def refresh_news(send: bool = True) -> list[dict]:
    """Fast news, around the clock: save new items and push the ones that hit a user's news rules."""
    if not _news_lock.acquire(blocking=False):
        return []
    try:
        with session_scope() as s:
            first = s.scalar(select(NewsItem.id).limit(1)) is None
            new = services.refresh_news(s)
            if new and not first:  # the first load is a week of backfill, not news
                user = services.get_user(s)
                news_alerts(s, user, new, services.held_names(s, user), now_cn().date(), send=send)
            return new
    except Exception:
        log.exception("news refresh failed")
        return []
    finally:
        _news_lock.release()


def refresh_moves(send: bool = True, force: bool = False) -> list[dict]:
    """Intraday moves every minute in the session (and once on startup); the holder's shares get a push
    (MOVE_HOLDING), except for the moves loaded when catching up on a day."""
    now = now_cn()
    if not force and not (now.weekday() < 5 and time(9, 25) <= now.time() <= time(15, 2)):
        return []
    try:
        with session_scope() as s:
            day = services.market_day(s)
            if now.time() < time(9, 25) and day == now.date():  # before the auction the site still shows the last session
                day = services.trading_days(s, day - timedelta(days=14), day - timedelta(days=1))[-1]
        new, catching_up = services.refresh_moves(day)
        if new and not catching_up:
            with session_scope() as s:
                user = services.get_user(s)
                move_alerts(s, user, new, services.held_names(s, user), now.date(), send=send)
        return new
    except Exception:
        log.exception("moves refresh failed")
        return []


def refresh_market_soon() -> None:
    threading.Thread(target=refresh_market, kwargs={"force": True}, name="market-refresh", daemon=True).start()
    threading.Thread(target=refresh_moves, kwargs={"force": True}, name="moves-refresh", daemon=True).start()


def close_review(send: bool = True) -> dict | None:
    """Write today's review after the close and push its first part. Skipped on days without trading."""
    with session_scope() as s:
        user = services.get_user(s)
        today = now_cn().date()
        if services.market_day(s) != today:
            return None
        r = services.generate_review(s, user, today)
        conn = connections.load(s, user)
    if send and conn.push_close_review:
        head = r["text"].split("\n\n")[0].replace("### 今天", "").strip()
        n = len(r["facts"]["fills"])
        push(conn, f"[Antares] {today:%m-%d} 收盘复盘", f"{head}\n今天 {n} 笔成交。完整复盘和留给你的问题在复盘页。")
    return r


def sync_tzzb(midday: bool = False) -> None:
    """Pull fills from 同花顺投资账本 for a connected user whose schedule includes this run (app/tzzb.py)."""
    from . import tzzb

    with session_scope() as s:
        user = services.get_user(s)
        st = tzzb.status(s, user)
        if not st["connected"] or st["schedule"] == "off" or (midday and st["schedule"] != "twice"):
            return
        try:
            tzzb.sync(s, user)
        except tzzb.TzzbError:
            pass  # recorded as last_error, shown on the settings page


def after_close() -> None:
    sync_tzzb()
    scan_inbox()
    refresh_prices()
    refresh_market(force=True)
    try:
        close_review()
    except Exception:
        log.exception("close review failed")


def weekly_report(send: bool = True) -> str:
    today = now_cn().date()
    monday = today - timedelta(days=today.weekday())
    with session_scope() as s:
        user = services.get_user(s)
        ctx = services.build_context(s, user, lookback_days=60, live=False)
        versus = services.versus_payload(ctx, "week")
        pos = services.positions_payload(ctx, s, user)
        v = services.weekly_violations(ctx, s, user, monday)
        conn = connections.load(s, user)
    m = pos["margin"]
    lines = [f"本周（{monday:%m-%d} 起）"]
    if versus.get("actual"):
        lines.append(f"本周盈亏 {versus['actual'][-1]:,.0f}；同样仓位放在沪深300 {versus['benchmark'][-1]:,.0f}；"
                     f"{'跑赢' if versus['excess'] >= 0 else '跑输'} {abs(versus['excess']):,.0f}")
    lines.append(f"净资产 {m['net_asset']:,.0f}，杠杆 {m['leverage'] or 1:.2f} 倍")
    if pos["positions"]:
        top = pos["positions"][0]
        lines.append(f"最大持仓 {top['name']} 占 {top['share_of_net'] or 0:.0%}")
    lines.append(f"补仓（低于成本加仓）{len(v['add_to_loser'])} 次；回撤期入金 {len(v['deposits_after_drawdown'])} 次；卖出盈利单 {v['winners_sold']} 次")
    for a in v["add_to_loser"][:5]:
        lines.append(f"  · {a['day']} {a['code']} 买入价 {a['price']} < 成本 {a['avg_cost']}")
    text = "\n".join(lines)
    if send and conn.push_weekly:
        push(conn, "[Antares] 周报", text)
    return text


def start_scheduler() -> BackgroundScheduler:
    st = get_settings()
    sched = BackgroundScheduler(timezone=CN)  # cron times below are Beijing time on any computer
    sched.add_job(scan_inbox, "interval", minutes=10, id="inbox")
    sched.add_job(check_alerts, "interval", seconds=st.quote_interval_seconds, id="alerts")
    sched.add_job(refresh_prices, "interval", minutes=30, id="prices")
    sched.add_job(refresh_market, "cron", day_of_week="mon-fri", hour="9-15", minute="*/3", id="market")
    sched.add_job(refresh_news, "interval", minutes=NEWS_EVERY_MINUTES, id="news", next_run_time=now_cn())
    sched.add_job(refresh_moves, "cron", day_of_week="mon-fri", hour="9-15", minute="*", id="moves")
    # 40 minutes after the A-share close (app/clock.py); Hong Kong, US and crypto get their own job when those assets arrive
    sched.add_job(after_close, "cron", id="after_close", **review_time("cn").cron())
    sched.add_job(weekly_report, "cron", day_of_week="fri", hour=16, minute=0, id="weekly")
    sched.add_job(sync_tzzb, "cron", day_of_week="mon-fri", hour=11, minute=45, kwargs={"midday": True}, id="tzzb_midday")
    sched.start()
    return sched
