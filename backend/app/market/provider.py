"""Market data providers behind one interface, so the free source can be swapped for a licensed one
(or a user-supplied token) without touching the rest of the app."""
from __future__ import annotations

import logging
import pickle
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from datetime import date, timedelta
from pathlib import Path
from typing import Protocol
from ..clock import now_cn, today_cn

log = logging.getLogger(__name__)

ETF_PREFIXES = ("15", "51", "56", "58", "16", "50")


def is_etf(code: str) -> bool:
    return code.startswith(ETF_PREFIXES)


class MarketProvider(Protocol):
    name: str

    def quotes(self, codes: list[str]) -> dict[str, dict]:
        """Realtime quotes: {code: {price, prev_close, pct, name}}."""

    def daily_closes(self, code: str, start: date, end: date) -> dict[date, float]:
        """Unadjusted daily closes."""

    def trading_days(self, start: date, end: date) -> list[date]:
        ...

    def code_by_name(self) -> dict[str, str]:
        ...

    # market-wide data; every method returns an empty answer when the source is unreachable
    def indices(self) -> dict:
        """{indices: [{code, name, price, pct}], breadth: {up, down, flat} | None, turnover, source}."""

    def distribution(self) -> dict[int, int]:
        """Today's count of shares per move bucket, -11 (limit down) .. 11 (limit up)."""

    def limit_pool(self, kind: str, day: date) -> list[dict]:
        """kind: zt (limit up), dt (limit down), zb (touched limit up, then opened)."""

    def boards(self, level: str, top: int | None = None, ascending: bool = False) -> list[dict]:
        """Sector boards with today's change; level l1 / l2 / concept."""

    def board_history(self, code: str, days: int) -> list[tuple[date, float]]:
        ...

    def industries(self, codes: list[str]) -> dict[str, str]:
        """Each share's second-level industry name (matches l2 board names)."""

    def turnover_history(self, start: date, end: date) -> dict[date, float]:
        """Past days' 两市成交额 (yuan), the same measure as indices()["turnover"]."""

    def board_flow(self, code: str) -> list[tuple[str, float]]:
        """A board's cumulative main-force net inflow through the latest session, per minute."""

    def global_quotes(self) -> list[dict]:
        """Outside markets: [{code, name, price, pct, at}] (sources.GLOBAL)."""

    def board_names(self, codes: list[str]) -> dict[str, str]:
        """Names for board codes of any kind (news tags boards the board lists do not carry)."""

    def news(self, pages: int = 1) -> list[dict]:
        """Latest fast-news items, newest first (sources.em_news for the shape)."""

    def billboard(self, day: date) -> list[dict]:
        """The dragon-tiger list for a day, one row per share (sources.em_billboard)."""

    def moves(self, pages: int = 1) -> list[dict]:
        """Today's intraday moves across the market, newest first (sources.em_stock_changes)."""

    def stock_margin(self, code: str) -> dict[date, float]:
        """A share's financing balance over about the last year."""

    def org_trades(self, code: str) -> list[tuple[date, float]]:
        """Days the share was on the list with institution seats: (day, institutions' net buy), newest first."""

    def env_series(self, key: str, start: date) -> dict[date, float]:
        """A daily market-environment series from `start`, keyed as sources.ENV_SERIES (index closes and P/E,
        whole-market turnover, 10-year yields in percent, the market's margin balance and float value)."""


class OfflineProvider:
    """No network. Uses only what is already cached in the database."""

    name = "offline"

    def quotes(self, codes):
        return {}

    def daily_closes(self, code, start, end):
        return {}

    def trading_days(self, start, end):
        return []

    def code_by_name(self):
        return {}

    def indices(self):
        return {}

    def distribution(self):
        return {}

    def limit_pool(self, kind, day):
        return []

    def boards(self, level, top=None, ascending=False):
        return []

    def board_history(self, code, days):
        return []

    def industries(self, codes):
        return {}

    def env_series(self, key, start):
        return {}

    def turnover_history(self, start, end):
        return {}

    def board_flow(self, code):
        return []

    def global_quotes(self):
        return []

    def board_names(self, codes):
        return {}

    def news(self, pages=1):
        return []

    def billboard(self, day):
        return []

    def moves(self, pages=1):
        return []

    def stock_margin(self, code):
        return {}

    def org_trades(self, code):
        return []


def trading_now() -> bool:
    """Inside a weekday A-share session, give or take a few minutes (holidays count as sessions: only pacing)."""
    from ..clock import now_cn

    t = now_cn()
    return t.weekday() < 5 and (9, 15) <= (t.hour, t.minute) <= (15, 5)


MARKET_LABELS = {"distribution": "涨跌分布", "pool": "涨跌停池", "boards": "板块", "board_history": "板块历史", "industries": "所属行业", "env": "市场环境", "turnover_history": "历史成交额", "board_flow": "板块资金",
                 "global": "外盘", "global_more": "外盘 A50 / 离岸人民币", "news": "快讯", "board_names": "板块名称", "billboard": "龙虎榜", "moves": "盘口异动", "stock_margin": "个股两融",
                 "org_trades": "机构席位"}


class AkshareProvider:
    """Free data via akshare (scrapes public sites). Fine for personal use; not licensed for resale."""

    name = "akshare"

    def __init__(self):
        import akshare as ak  # imported lazily: optional dependency

        from .sources import calendar_chain, daily_chain, index_chain, market_chains, quote_chain

        self.ak = ak
        self.history = daily_chain()  # Tencent, then Sina, then Eastmoney
        self.live = quote_chain()  # Eastmoney, then Tencent
        self.index = index_chain()  # Eastmoney (with breadth), then Tencent (levels only)
        self.market = market_chains()
        self.calendar = calendar_chain()  # Shanghai Composite bars: Eastmoney, then Sina

    def quotes(self, codes: list[str]) -> dict[str, dict]:
        return self.live(sorted(set(codes)))

    def daily_closes(self, code: str, start: date, end: date) -> dict[date, float]:
        return self.history(code, start, end)

    def status(self) -> dict:
        return {
            "daily": self.history.status(),
            "quotes": self.live.status(),
            "calendar": self.calendar.status(),
            "market": [{**x, "name": f"大盘 {x['name']}"} for x in self.index.status()]
            + [{**x, "name": f"{label} {x['name']}"} for key, label in MARKET_LABELS.items() for x in self.market[key].status()],
        }

    def indices(self) -> dict:
        return self.index() or {}

    def distribution(self) -> dict[int, int]:
        return self.market["distribution"]() or {}

    def limit_pool(self, kind: str, day: date) -> list[dict]:
        return self.market["pool"](kind, day) or []

    def boards(self, level: str, top: int | None = None, ascending: bool = False) -> list[dict]:
        return self.market["boards"](level, top, ascending) or []

    def board_history(self, code: str, days: int) -> list[tuple[date, float]]:
        return self.market["board_history"](code, days) or []

    def industries(self, codes: list[str]) -> dict[str, str]:
        return self.market["industries"](sorted(set(codes))) or {}

    def env_series(self, key: str, start: date) -> dict[date, float]:
        return self.market["env"](key, start) or {}

    def turnover_history(self, start: date, end: date) -> dict[date, float]:
        return self.market["turnover_history"](start, end) or {}

    def board_flow(self, code: str) -> list[tuple[str, float]]:
        return self.market["board_flow"](code) or []

    def global_quotes(self) -> list[dict]:
        from .sources import GLOBAL

        got = {q["code"]: q for q in (self.market["global"]() or []) + (self.market["global_more"]() or [])}
        return [got[k] for k, _, _ in GLOBAL if k in got]

    def board_names(self, codes: list[str]) -> dict[str, str]:
        return self.market["board_names"](codes) or {}

    def news(self, pages: int = 1) -> list[dict]:
        return self.market["news"](pages) or []

    def billboard(self, day: date) -> list[dict]:
        return self.market["billboard"](day) or []

    def moves(self, pages: int = 1) -> list[dict]:
        return self.market["moves"](pages) or []

    def stock_margin(self, code: str) -> dict[date, float]:
        return self.market["stock_margin"](code) or {}

    def org_trades(self, code: str) -> list[tuple[date, float]]:
        return self.market["org_trades"](code) or []

    def trading_days(self, start: date, end: date) -> list[date]:
        days = self.calendar(start, end)
        if days:
            return sorted(days)
        try:  # last resort: akshare's own calendar (needs a JavaScript runtime, which slim images may lack)
            df = self.ak.tool_trade_date_hist_sina()
            days = [d if isinstance(d, date) else date.fromisoformat(str(d)[:10]) for d in df["trade_date"]]
            return [d for d in days if start <= d <= end]
        except Exception as exc:
            log.warning("trade calendar failed: %s", exc)
            return []

    def code_by_name(self) -> dict[str, str]:
        """Shares, plus exchange-traded funds (ETF, LOF): margin exports without a code column hold both."""
        out: dict[str, str] = {}
        lists = [("shares", self.ak.stock_info_a_code_name, "name", "code"),
                 ("etf", self.ak.fund_etf_spot_em, "名称", "代码"),
                 ("lof", self.ak.fund_lof_spot_em, "名称", "代码")]
        for label, fn, name_col, code_col in lists:
            try:
                df = fn()
                out.update({str(r[name_col]): str(r[code_col]) for _, r in df.iterrows()})
            except Exception as exc:
                log.warning("%s code/name list failed: %s", label, exc)
        return out


class SavedAnswers:
    """The last good answer for each live market view (boards, mood, limit pools, industry tags), kept on disk.
    The sites behind them sometimes refuse connections for hours, and the in-memory cache is gone after a
    restart; without this the market page loses whole sections instead of showing the latest numbers it had."""

    def __init__(self, path: Path | None, every: float = 60.0):
        self.path, self.every = path, every
        self.data: dict[str, tuple[str, object]] = {}  # key -> (Beijing time saved, answer)
        self.lock = threading.Lock()
        self.last_write = 0.0
        if path and path.exists():
            try:
                self.data = pickle.loads(path.read_bytes())
            except Exception as exc:  # a broken cache file only costs the saved copies
                log.warning("saved market answers unreadable: %s", exc)

    def put(self, key: str, answer) -> None:
        """A key may end in "@<date>" (one trading day's answer); saving it drops older days of the same view."""
        with self.lock:
            family = key.split("@")[0] + "@" if "@" in key else None
            if family:
                for old in [k for k in self.data if k.startswith(family) and k != key]:
                    del self.data[old]
            self.data[key] = (now_cn().isoformat(timespec="minutes"), answer)
            if self.path is None or time.monotonic() - self.last_write < self.every:
                return
            self.last_write = time.monotonic()
            tmp = self.path.with_suffix(".tmp")
            try:
                tmp.write_bytes(pickle.dumps(self.data))
                tmp.replace(self.path)
            except OSError as exc:
                log.warning("could not save market answers: %s", exc)

    def get(self, key: str):
        return self.data.get(key)


class GuardedProvider:
    """Keeps slow or unreachable data sites from hanging the app.

    Free sources have no timeouts of their own, so every call runs in a worker thread and is abandoned
    after `timeout` seconds. After repeated errors a call type is skipped for a while (circuit breaker),
    so one dead site costs seconds, not minutes. Slow-changing answers are cached.
    """

    def __init__(self, inner, timeout: float = 8.0, cooldown: float = 300.0, quote_ttl: float = 15.0, history_timeout: float = 40.0,
                 saved: SavedAnswers | None = None):
        self.inner, self.name = inner, inner.name
        self.saved = saved or SavedAnswers(None)
        self.served_saved: dict[str, str] = {}  # key -> when the saved copy now being served was taken
        self.timeout, self.cooldown, self.quote_ttl = timeout, cooldown, quote_ttl
        self.history_timeout = history_timeout  # the history chain may try several sites, each with its own timeout
        # Live answers (quotes, mood, boards) and slow downloads (history, calendar) get separate workers, so a
        # page never waits behind a backfill: a queued call would burn its timeout before it even started.
        self.pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="market-live")
        self.slow_pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="market-history")
        self.fails: dict[str, int] = {}
        self.open_until: dict[str, float] = {}
        self.cache: dict[str, tuple[float, object]] = {}
        self.quote_cache: dict[str, tuple[float, dict]] = {}
        self.quote_job = None
        self.swr_jobs: dict[str, object] = {}
        self.industry_cache: dict[str, tuple[float, str]] = {}
        for code, name in (self.saved.get("industries") or (None, {}))[1].items():
            self.industry_cache[code] = (float("-inf"), name)  # used until a fresh tag arrives

    def _call(self, kind: str, fn, default, timeout: float | None = None, slow: bool = False):
        if self.open_until.get(kind, 0) > time.monotonic():
            return default
        wait = timeout or self.timeout
        try:
            res = (self.slow_pool if slow else self.pool).submit(fn).result(timeout=wait)
        except FutureTimeout:
            log.warning("market %s timed out after %ss", kind, wait)
            res = None
        except Exception as exc:
            log.warning("market %s failed: %s", kind, exc)
            res = None
        if res is not None:  # an empty answer is still an answer (e.g. a suspended stock)
            self.fails[kind] = 0
            return res
        self.fails[kind] = self.fails.get(kind, 0) + 1
        if self.fails[kind] >= 3:
            self.open_until[kind] = time.monotonic() + self.cooldown
            self.fails[kind] = 0
            log.warning("market %s paused for %ss after repeated failures", kind, self.cooldown)
        return default

    def _cached(self, key: str, ttl: float, fn, default, timeout: float | None = None, slow: bool = False):
        hit = self.cache.get(key)
        if hit and time.monotonic() - hit[0] < ttl:
            return hit[1]
        res = self._call(key, fn, None, timeout=timeout, slow=slow)
        if res:
            self.cache[key] = (time.monotonic(), res)
            return res
        return hit[1] if hit else default

    def quotes(self, codes: list[str]) -> dict[str, dict]:
        """Never holds a page for long: serve what is cached and refresh in the background when stale."""
        now = time.monotonic()
        wanted = sorted(set(codes))
        have = {c: self.quote_cache[c] for c in wanted if c in self.quote_cache}
        stale = len(have) < len(wanted) or any(now - ts > self.quote_ttl for ts, _ in have.values())
        if stale and (self.quote_job is None or self.quote_job.done()):
            def refresh():
                got = self.inner.quotes(wanted)
                t = time.monotonic()
                for c, q in got.items():
                    self.quote_cache[c] = (t, q)

            self.quote_job = self.pool.submit(refresh)
            if not have:  # first load: worth a short wait
                try:
                    self.quote_job.result(timeout=4)
                except Exception:
                    pass
        return {c: self.quote_cache[c][1] for c in wanted if c in self.quote_cache}

    def _swr(self, key: str, ttl: float, fn, default):
        """Stale-while-revalidate: answer from cache at once and refresh in the background when stale.
        Only the very first request for a key waits (briefly) for the site."""
        hit = self.cache.get(key)
        fresh = hit and time.monotonic() - hit[0] < ttl
        job = self.swr_jobs.get(key)
        if not fresh and (job is None or job.done()):
            def refresh():
                res = self._call(key, fn, None)
                if res:
                    self.cache[key] = (time.monotonic(), res)
                    self.saved.put(key, res)
                    self.served_saved.pop(key, None)

            job = self.swr_jobs[key] = self.pool.submit(refresh)
        if hit is None and job is not None:
            try:
                job.result(timeout=4)
            except Exception:
                pass
            hit = self.cache.get(key)
        if hit:
            return hit[1]
        kept = self.saved.get(key)
        if kept:
            self.served_saved[key] = kept[0]
            return kept[1]
        return default

    def saved_at(self, *keys: str) -> str | None:
        """When the oldest saved copy among these views was taken, if any of them is being served from disk."""
        got = [self.served_saved[k] for k in keys if k in self.served_saved]
        return min(got) if got else None

    def indices(self) -> dict:
        return self._swr("indices", 20, self.inner.indices, {})

    def distribution(self) -> dict[int, int]:
        return self._swr("distribution", 30, self.inner.distribution, {})

    def limit_pool(self, kind: str, day: date) -> list[dict]:
        if day == today_cn():
            return self._swr(f"pool:{kind}@{day.isoformat()}", 60, lambda: self.inner.limit_pool(kind, day), [])
        return self._call("pool_history", lambda: self.inner.limit_pool(kind, day), [], timeout=15, slow=True)

    def boards(self, level: str, top: int | None = None, ascending: bool = False) -> list[dict]:
        # every 3 minutes, like jobs.refresh_market: asking more often is what gets an address cut off
        return self._swr(f"boards:{level}:{top}:{ascending}", 180, lambda: self.inner.boards(level, top, ascending), [])

    def board_flow(self, code: str) -> list[tuple[str, float]]:
        # Asked only while the flow view is open, a dozen boards at a time, from Eastmoney's push2 hosts, which
        # cut off a whole address that asks too often: every 10 minutes in the session, and once after it
        # (a closed session's curve no longer changes).
        return self._swr(f"board_flow:{code}", 600 if trading_now() else 6 * 3600, lambda: self.inner.board_flow(code), [])

    def global_quotes(self) -> list[dict]:
        return self._swr("global", 120, self.inner.global_quotes, [])

    def board_names(self, codes: list[str]) -> dict[str, str]:
        """Background job only (services.refresh_news learns names once per code)."""
        return self._call("board_names", lambda: self.inner.board_names(codes), {}, timeout=10, slow=True)

    def news(self, pages: int = 1) -> list[dict]:
        """Background job only (services.refresh_news); pages read what it saved."""
        return self._call("news", lambda: self.inner.news(pages), [], timeout=self.history_timeout, slow=True)

    def billboard(self, day: date) -> list[dict]:
        # published after the close and final by evening; a past day never changes
        return self._swr(f"billboard:{day.isoformat()}", 1800 if day >= today_cn() - timedelta(days=1) else 86400, lambda: self.inner.billboard(day), [])

    def moves(self, pages: int = 1) -> list[dict]:
        """Background job only (services.refresh_moves)."""
        return self._call("moves", lambda: self.inner.moves(pages), [], timeout=15, slow=True)

    def stock_margin(self, code: str) -> dict[date, float]:
        return self._swr(f"stock_margin:{code}", 3600, lambda: self.inner.stock_margin(code), {})

    def org_trades(self, code: str) -> list[tuple[date, float]]:
        return self._swr(f"org_trades:{code}", 1800, lambda: self.inner.org_trades(code), [])

    def board_history(self, code: str, days: int) -> list[tuple[date, float]]:
        return self._call("board_history", lambda: self.inner.board_history(code, days), [], timeout=15, slow=True)

    def industries(self, codes: list[str]) -> dict[str, str]:
        """Industry tags change rarely: kept for a day per share."""
        now = time.monotonic()
        missing = [c for c in set(codes) if c not in self.industry_cache or now - self.industry_cache[c][0] > 86400]
        if missing:
            got = self._call("industries", lambda: self.inner.industries(missing), {})
            for c, name in got.items():
                self.industry_cache[c] = (now, name)
            if got:
                self.saved.put("industries", {c: v[1] for c, v in self.industry_cache.items()})
        return {c: self.industry_cache[c][1] for c in codes if c in self.industry_cache}

    def turnover_history(self, start, end):
        return self._call("turnover_history", lambda: self.inner.turnover_history(start, end), {}, timeout=self.history_timeout, slow=True)

    def env_series(self, key, start):
        """Downloaded only by the background job (services.refresh_env), never during a page request."""
        return self._call("env", lambda: self.inner.env_series(key, start), {}, timeout=self.history_timeout, slow=True)

    def daily_closes(self, code, start, end):
        return self._call("daily_closes", lambda: self.inner.daily_closes(code, start, end), {}, timeout=self.history_timeout, slow=True)

    def status(self) -> dict:
        inner = self.inner.status() if hasattr(self.inner, "status") else {}
        paused = [k for k, t in self.open_until.items() if t > time.monotonic()]
        return {**inner, "paused": paused}

    def trading_days(self, start, end):
        days = self._cached("calendar", 3600, lambda: self.inner.trading_days(date(2015, 1, 1), today_cn()), [], timeout=30, slow=True)
        return [d for d in days if start <= d <= end]

    def code_by_name(self):
        return self._cached("names", 24 * 3600, self.inner.code_by_name, {}, timeout=40, slow=True)  # three lists, one paged


_provider = None


def get_provider() -> MarketProvider:
    global _provider
    if _provider is None:
        from ..config import get_settings

        choice = get_settings().market_provider
        if choice == "akshare":
            try:
                _provider = GuardedProvider(AkshareProvider(), saved=SavedAnswers(get_settings().data_dir / "market-saved.pkl"))
            except ImportError:
                log.warning("akshare not installed; falling back to offline provider")
                _provider = OfflineProvider()
        elif choice == "demo":
            from .demo import DemoProvider

            _provider = DemoProvider()
        else:
            _provider = OfflineProvider()
    return _provider


def set_provider(p) -> None:
    global _provider
    _provider = p
