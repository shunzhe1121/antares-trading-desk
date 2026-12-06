"""Small, dependency-free fetchers for the public quote sites, each with real HTTP timeouts.

Every source answers the same question in the same shape, and `Chain` tries them in order, skipping a
source that keeps failing for a while. Eastmoney's history host is known to cut off scrapers, so daily
closes come from Tencent first; live quotes come from Eastmoney first (one small request), then Tencent.
"""
from __future__ import annotations

import json
import logging
import math
import re
import time
from datetime import date, datetime, timedelta
from typing import Callable
from zoneinfo import ZoneInfo

import httpx
from ..clock import CN, now_cn, today_cn

log = logging.getLogger(__name__)

TIMEOUT = httpx.Timeout(8.0, connect=3.0)
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}


def market_of(code: str) -> str:
    """sh / sz / bj, by code prefix."""
    if code.startswith(("6", "5", "9")):
        return "sh"
    if code.startswith(("4", "8")) or code.startswith("92"):
        return "bj"
    return "sz"


def _num(v) -> float | None:
    """Price fields carry NaN, 0 or '-' for suspended or not-yet-traded rows; treat those as missing."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) and f > 0 else None


def _get(url: str, *, headers: dict | None = None, timeout: httpx.Timeout = TIMEOUT, **params) -> httpx.Response:
    r = httpx.get(url, params=params or None, headers=headers or HEADERS, timeout=timeout, follow_redirects=True)
    r.raise_for_status()
    return r


# Eastmoney serves the same quote API from many numbered hosts and cuts off one host at a time when it sees
# too many requests from an address. Rotate on a refused connection and stay on whichever host answered.
EM_HOSTS = ["push2.eastmoney.com", "82.push2.eastmoney.com", "17.push2.eastmoney.com", "7.push2.eastmoney.com", "40.push2.eastmoney.com"]
EM_DELAYED = "push2delay.eastmoney.com"  # same data 15 minutes late; fine for sector boards, not for prices
EM_HEADERS = {**HEADERS, "Referer": "https://quote.eastmoney.com/"}
EM_TIMEOUT = httpx.Timeout(4.0, connect=2.0)  # several hosts must fit in one call's budget
_em_host = 0


def _em(path: str, delayed_ok: bool = False, **params) -> httpx.Response:
    global _em_host
    hosts = EM_HOSTS + ([EM_DELAYED] if delayed_ok else [])
    last: Exception | None = None
    for i in range(len(hosts)):
        k = (_em_host + i) % len(hosts)
        try:
            r = _get(f"https://{hosts[k]}{path}", headers=EM_HEADERS, timeout=EM_TIMEOUT, **params)
        except httpx.HTTPError as exc:  # refused, cut off, timed out, or an error status
            last = exc
            continue
        if k < len(EM_HOSTS):
            _em_host = k
        return r
    raise last or RuntimeError("no Eastmoney host answered")


# ------------------------------------------------------------------ daily closes

def tencent_daily(code: str, start: date, end: date) -> dict[date, float]:
    sym = market_of(code) + code
    count = min(2000, max(10, int((end - start).days * 0.75) + 10))
    r = _get(f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={sym},day,{start:%Y-%m-%d},{end:%Y-%m-%d},{count},")
    node = ((r.json().get("data") or {}).get(sym) or {})
    rows = node.get("day") or node.get("qfqday") or []
    out = {}
    for row in rows:
        if isinstance(row, list) and len(row) >= 3:
            d = date.fromisoformat(str(row[0])[:10])
            if start <= d <= end and (c := _num(row[2])) is not None:
                out[d] = c
    return out


def sina_daily(code: str, start: date, end: date) -> dict[date, float]:
    sym = market_of(code) + code
    count = min(1023, max(10, (today_cn() - start).days + 10))
    r = _get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData", symbol=sym, scale=240, ma="no", datalen=count)
    out = {}
    for row in r.json() or []:
        d = date.fromisoformat(str(row.get("day"))[:10])
        if start <= d <= end and (c := _num(row.get("close"))) is not None:
            out[d] = c
    return out


def eastmoney_daily(code: str, start: date, end: date) -> dict[date, float]:
    secid = f"{1 if market_of(code) == 'sh' else 0}.{code}"
    r = _get(
        "https://push2his.eastmoney.com/api/qt/stock/kline/get",
        secid=secid, fields1="f1", fields2="f51,f53", klt=101, fqt=0, beg=f"{start:%Y%m%d}", end=f"{end:%Y%m%d}", lmt=2000,
        ut="fa5fd1943c7b386f172d6893dbfba10b",
    )
    out = {}
    for line in ((r.json().get("data") or {}).get("klines") or []):
        d_s, _, c_s = line.partition(",")
        d = date.fromisoformat(d_s[:10])
        if (c := _num(c_s.split(",")[0])) is not None:
            out[d] = c
    return out


# ------------------------------------------------------------------ trading calendar
# The days the Shanghai Composite has a bar are the trading days. One request covers years.

def eastmoney_calendar(start: date, end: date) -> list[date]:
    r = _get(
        "https://push2his.eastmoney.com/api/qt/stock/kline/get",
        secid="1.000001", fields1="f1", fields2="f51", klt=101, fqt=0, beg=f"{start:%Y%m%d}", end=f"{end:%Y%m%d}", lmt=10000,
        ut="fa5fd1943c7b386f172d6893dbfba10b",
    )
    return [date.fromisoformat(str(k)[:10]) for k in ((r.json().get("data") or {}).get("klines") or [])]


def sina_calendar(start: date, end: date) -> list[date]:
    count = min(1023, max(10, (today_cn() - start).days + 10))  # the site serves at most ~4 years
    r = _get("https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData", symbol="sh000001", scale=240, ma="no", datalen=count)
    days = [date.fromisoformat(str(row.get("day"))[:10]) for row in (r.json() or [])]
    return [d for d in days if start <= d <= end]


def calendar_chain() -> Chain:
    return Chain([Source("东方财富", eastmoney_calendar), Source("新浪", sina_calendar)])


# ------------------------------------------------------------------ live quotes

def eastmoney_quotes(codes: list[str]) -> dict[str, dict]:
    if not codes:
        return {}
    secids = ",".join(f"{1 if market_of(c) == 'sh' else 0}.{c}" for c in codes)
    r = _em("/api/qt/ulist.np/get", fltt=2, invt=2, fields="f12,f14,f2,f18,f5", secids=secids)
    out = {}
    for row in ((r.json().get("data") or {}).get("diff") or []):
        if q := _quote(row.get("f2"), row.get("f18"), row.get("f14"), row.get("f5")):
            out[str(row.get("f12"))] = q
    return out


def tencent_quotes(codes: list[str]) -> dict[str, dict]:
    if not codes:
        return {}
    r = _get("https://qt.gtimg.cn/q=" + ",".join(market_of(c) + c for c in codes))
    text = r.content.decode("gbk", errors="replace")
    out = {}
    for line in text.split(";"):
        if '="' not in line:
            continue
        f = line.split('="', 1)[1].rstrip('"\n ').split("~")
        if len(f) > 4 and (q := _quote(f[3], f[4], f[1], f[6] if len(f) > 6 else None)):
            out[f[2]] = q
    return out


def _quote(price, prev, name, volume=None) -> dict | None:
    """`volume` (shares or lots, 0 = nothing traded yet today) tells a suspended share apart in the session."""
    p, pc = _num(price), _num(prev)
    if p is None:
        return None
    return {"price": p, "prev_close": pc or p, "pct": (p / pc - 1) if pc else 0.0, "name": name or "", "volume": _float(volume)}


# ------------------------------------------------------------------ market-wide (indices, breadth, limit pools, boards)

# Shown indices, in order. Breadth and turnover come from the all-share composites (上证指数 covers every
# Shanghai share, 深证综指 every Shenzhen share, 北证50's counts cover the Beijing board).
INDICES = [("000001", "1", "上证指数"), ("399001", "0", "深证成指"), ("399006", "0", "创业板指"), ("000688", "1", "科创50"), ("000300", "1", "沪深300"), ("899050", "0", "北证50")]
BREADTH = [("000001", "1"), ("399106", "0"), ("899050", "0")]
TURNOVER = ("000001", "399106")  # 两市成交额 = Shanghai + Shenzhen composites
EM_EX_UT = "7eea3edcaed734bea9cbfc24409ed989"  # public token the limit-pool pages send


def _int(v) -> int | None:
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _float(v) -> float | None:
    """Like _num but keeps zero and negative values (money flows)."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def _pct(v) -> float | None:
    """Eastmoney sends percent points (1.23 = 1.23%) or '-' when there is no trade yet."""
    f = _float(v)
    return None if f is None else f / 100


def em_indices() -> dict:
    """Index levels, up / down counts, 两市成交额, and `day`: the trading day the figures belong to (from the
    quote time), so a pre-open answer or an old saved copy is never filed as today's."""
    wanted = {c: m for c, m, _ in INDICES} | {c: m for c, m in BREADTH}
    r = _em("/api/qt/ulist.np/get", fltt=2, invt=2, fields="f12,f14,f2,f3,f6,f104,f105,f106,f124", secids=",".join(f"{m}.{c}" for c, m in wanted.items()))
    rows = {str(x.get("f12")): x for x in ((r.json().get("data") or {}).get("diff") or [])}
    stamps = [t for x in rows.values() if (t := _int(x.get("f124")))]
    day = datetime.fromtimestamp(max(stamps), CN).date().isoformat() if stamps else None
    indices = []
    for code, _, name in INDICES:
        x = rows.get(code)
        if x and _num(x.get("f2")) is not None:
            indices.append({"code": code, "name": name, "price": _num(x.get("f2")), "pct": _pct(x.get("f3")) or 0.0})
    counts = [(_int(rows.get(c, {}).get("f104")), _int(rows.get(c, {}).get("f105")), _int(rows.get(c, {}).get("f106"))) for c, _ in BREADTH]
    breadth = None
    if all(u is not None and d is not None for u, d, _ in counts):
        breadth = {"up": sum(u for u, _, _ in counts), "down": sum(d for _, d, _ in counts), "flat": sum(f or 0 for _, _, f in counts)}
    amounts = [_num(rows.get(c, {}).get("f6")) for c in TURNOVER]
    return {"indices": indices, "breadth": breadth, "turnover": sum(amounts) if all(amounts) else None, "day": day, "source": "东方财富"} if indices else {}


def em_turnover_history(start: date, end: date) -> dict[date, float]:
    """Past days' 两市成交额 (yuan): the same two composites as the live figure, from daily bars (f57 =
    turnover). Tencent's and Sina's index bars carry volume only. Up / down counts have no history anywhere
    free (the distribution endpoint ignores its date), so those build up from the days the app saw live."""
    per: list[dict[date, float]] = []
    for code in TURNOVER:
        secid = f"{1 if code.startswith('000') else 0}.{code}"
        r = _get("https://push2his.eastmoney.com/api/qt/stock/kline/get", secid=secid, fields1="f1", fields2="f51,f57", klt=101, fqt=0,
                 beg=f"{start:%Y%m%d}", end=f"{end:%Y%m%d}", lmt=500, ut="fa5fd1943c7b386f172d6893dbfba10b")
        rows = {}
        for line in ((r.json().get("data") or {}).get("klines") or []):
            d_s, _, a_s = str(line).partition(",")
            if (a := _num(a_s)) is not None:
                rows[date.fromisoformat(d_s[:10])] = a
        per.append(rows)
    return {d: sum(p[d] for p in per) for d in per[0] if all(d in p for p in per)}


def tencent_indices() -> dict:
    """Fallback: index levels and turnover only (Tencent has no up / down counts)."""
    syms = {c: ("sh" if m == "1" else "sz") + c for c, m, _ in INDICES} | {"399106": "sz399106"}
    r = _get("https://qt.gtimg.cn/q=" + ",".join(syms.values()))
    text = r.content.decode("gbk", errors="replace")
    got = {}
    for line in text.split(";"):
        if '="' not in line:
            continue
        f = line.split('="', 1)[1].rstrip('"\n ').split("~")
        if len(f) > 37:
            got[f[2]] = f
    indices = []
    for code, _, name in INDICES:
        f = got.get(code)
        if f and (p := _num(f[3])) is not None:
            pc = _num(f[4])
            indices.append({"code": code, "name": name, "price": p, "pct": (p / pc - 1) if pc else 0.0})
    amounts = [_num(got[c][37]) if c in got else None for c in TURNOVER]
    turnover = sum(amounts) * 10_000 if all(amounts) else None  # field 37 is in 万元
    stamps = [f[30][:8] for f in got.values() if len(f[30]) >= 8 and f[30][:8].isdigit()]  # yyyymmddHHMMSS
    day = f"{max(stamps)[:4]}-{max(stamps)[4:6]}-{max(stamps)[6:8]}" if stamps else None
    return {"indices": indices, "breadth": None, "turnover": turnover, "day": day, "source": "腾讯"} if indices else {}


def em_distribution() -> dict[int, int]:
    """How many shares moved by how much today. Keys -11..11: 11 = limit up, -11 = limit down, 0 = flat,
    k = a move of up to k percent (10 = more than 9% but not sealed), -k the same downwards."""
    r = _get("https://push2ex.eastmoney.com/getTopicZDFenBu", ut=EM_EX_UT, dpt="wz.ztzt")
    out: dict[int, int] = {}
    for item in ((r.json().get("data") or {}).get("fenbu") or []):
        for k, v in item.items():
            if (key := _int(k)) is not None and -11 <= key <= 11 and (n := _int(v)) is not None:
                out[key] = n
    return out


POOLS = {"zt": ("getTopicZTPool", "fbt:asc"), "dt": ("getTopicDTPool", "fund:asc"), "zb": ("getTopicZBPool", "fbt:asc")}


def em_limit_pool(kind: str, day: date) -> list[dict]:
    """Shares that hit limit up (zt), limit down (dt) or touched limit up and opened again (zb) on `day`.
    The site keeps a few weeks; an empty limit-up pool means no data for that day (a real trading day
    always has some), while an empty limit-down pool can simply mean none."""
    path, sort = POOLS[kind]
    r = _get(f"https://push2ex.eastmoney.com/{path}", ut=EM_EX_UT, dpt="wz.ztzt", Pageindex=0, pagesize=1000, sort=sort, date=f"{day:%Y%m%d}")
    data = r.json().get("data") or {}
    out = []
    for x in data.get("pool") or []:
        out.append({
            "code": str(x.get("c", "")),
            "name": x.get("n") or "",
            "pct": _pct(x.get("zdp")),
            "streak": _int(x.get("lbc")) or (1 if kind == "zt" else 0),
            "industry": x.get("hybk") or "",
            "first_seal": _int(x.get("fbt")),
            "breaks": _int(x.get("zbc")) or 0,
        })
    return out


BOARD_FS = {"l1": "m:90+s:2", "l2": "m:90+s:4", "concept": "m:90+t:3"}


def em_boards(level: str, top: int | None = None, ascending: bool = False) -> list[dict]:
    """Sector boards with today's change. l1 = 31 first-level industries, l2 = 128 second-level ones
    (the level a share's own industry tag uses), concept = concept boards (pass `top` for the ends)."""
    fields = "f12,f14,f3,f62,f164,f174,f104,f105,f128,f136,f140"
    out: list[dict] = []
    page = 1
    while True:
        r = _em("/api/qt/clist/get", delayed_ok=True, pn=page, pz=100, po=0 if ascending else 1, np=1, fltt=2, invt=2, fid="f3", fs=BOARD_FS[level], fields=fields)
        data = r.json().get("data") or {}
        rows = data.get("diff") or []
        for x in rows:
            pct = _pct(x.get("f3"))
            if pct is None:
                continue
            out.append({
                "code": str(x.get("f12")),
                "name": x.get("f14") or "",
                "pct": pct,
                "inflow": _float(x.get("f62")),  # main-force net inflow today, yuan
                "inflow5": _float(x.get("f164")),  # ... over the last 5 trading days
                "inflow10": _float(x.get("f174")),  # ... over the last 10
                "up": _int(x.get("f104")),
                "down": _int(x.get("f105")),
                "leader": x.get("f128") if x.get("f128") not in (None, "-") else None,
                "leader_pct": _pct(x.get("f136")),
                "source": "东方财富",
            })
        total = _int(data.get("total")) or 0
        if top is not None:  # one page holds plenty of ends, even with untraded boards skipped
            return out[:top]
        if not rows or page * 100 >= total or page >= 6:
            return out
        page += 1


def em_board_flow(code: str) -> list[tuple[str, float]]:
    """A board's main-force net inflow through the latest session, per minute: [(HH:MM, cumulative yuan)]."""
    r = _em("/api/qt/stock/fflow/kline/get", lmt=0, klt=1, secid=f"90.{code}", fields1="f1,f2,f3,f7", fields2="f51,f52")
    out = []
    for line in ((r.json().get("data") or {}).get("klines") or []):
        t_s, _, v_s = str(line).partition(",")
        if (v := _float(v_s.split(",")[0])) is not None:
            out.append((t_s[-5:], v))
    return out


def em_board_names(codes: list[str]) -> dict[str, str]:
    """Names of Eastmoney board codes (BKxxxx) of any kind: industry, concept, region, style."""
    out = {}
    for i in range(0, len(codes), 100):
        r = _em("/api/qt/ulist.np/get", fltt=2, invt=2, fields="f12,f14", secids=",".join(f"90.{c}" for c in codes[i:i + 100]))
        for x in ((r.json().get("data") or {}).get("diff") or []):
            if x.get("f12") and x.get("f14"):
                out[str(x["f12"])] = str(x["f14"])
    return out


# Outside markets shown beside the A-share day: (key, name, Tencent code). Tencent answers all of them in one
# request and sits outside Eastmoney's address cut-offs (push2 drops whole addresses that ask too often);
# A50 futures and the offshore yuan only Eastmoney carries, so they show whenever it answers.
GLOBAL = [("SPX", "标普500", "usINX"), ("IXIC", "纳斯达克", "usIXIC"), ("DJI", "道琼斯", "usDJI"), ("HSI", "恒生指数", "hkHSI"),
          ("A50", "A50期指", None), ("CL", "原油", "hf_CL"), ("GC", "黄金", "hf_GC"), ("CNH", "离岸人民币", None),
          ("N225", "日经225", "gzN225"), ("KS11", "韩国综指", "gzKS11")]
EM_GLOBAL = {"A50": "104.CN00Y", "CNH": "133.USDCNH"}
US_EAST = ZoneInfo("America/New_York")


def tencent_global() -> list[dict]:
    """Outside markets from Tencent's quote line. Three layouts share it: `us`/`hk` (fields split by ~, price 3,
    time 30, pct 32), `hf_` futures (split by commas: price 0, prev close 7, time 6, date 12) and `gz` world
    indices (code~name~time~price~change~pct)."""
    names = {tc: (k, n) for k, n, tc in GLOBAL if tc}
    r = _get("https://qt.gtimg.cn/q=" + ",".join(names))
    got: dict[str, dict] = {}
    for m in re.finditer(r'v_(\w+)="([^"]*)"', r.content.decode("gbk", "replace")):
        tc, body = m.group(1), m.group(2)
        if tc not in names:
            continue
        key, name = names[tc]
        price = pct = at = None
        if tc.startswith("hf_"):
            f = body.split(",")
            if len(f) >= 13 and (price := _num(f[0])) is not None:
                prev = _num(f[7])
                pct = price / prev - 1 if prev else _pct(f[1])
                at = f"{f[12]} {f[6][:5]}"
        elif tc.startswith("gz"):
            f = body.split("~")
            if len(f) >= 6 and (price := _num(f[3])) is not None:
                pct, at = _pct(f[5]), f[2][:16]
        else:
            f = body.split("~")
            if len(f) >= 33 and (price := _num(f[3])) is not None:
                pct, at = _pct(f[32]), f[30].replace("/", "-")[:16]
                if tc.startswith("us") and at:  # US quotes carry New York time; show Beijing time like the rest
                    try:
                        at = datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=US_EAST).astimezone(CN).strftime("%Y-%m-%d %H:%M")
                    except ValueError:
                        pass
        if price is not None:
            got[key] = {"code": key, "name": name, "price": price, "pct": pct, "at": at or None}
    return [got[k] for k, _, _ in GLOBAL if k in got]


def em_global() -> list[dict]:
    """The outside markets only Eastmoney carries (EM_GLOBAL)."""
    r = _em("/api/qt/ulist.np/get", fltt=2, invt=2, fields="f12,f13,f2,f3,f124", secids=",".join(EM_GLOBAL.values()))
    rows = {f"{x.get('f13')}.{x.get('f12')}": x for x in ((r.json().get("data") or {}).get("diff") or [])}
    out = []
    for key, name, _ in GLOBAL:
        x = rows.get(EM_GLOBAL.get(key, ""))
        if x and (p := _num(x.get("f2"))) is not None:
            at = _int(x.get("f124"))
            out.append({"code": key, "name": name, "price": p, "pct": _pct(x.get("f3")),
                        "at": datetime.fromtimestamp(at, CN).strftime("%Y-%m-%d %H:%M") if at else None})
    return out


# ------------------------------------------------------------------ dragon-tiger list, moves, per-share crowding

def em_billboard(day: date) -> list[dict]:
    """The exchanges' dragon-tiger list for `day`, one row per share (a share listed for several reasons
    shows them all), with the net of the listed seats and of institution seats."""
    rows = _em_rows("RPT_DAILYBILLBOARD_DETAILSNEW", f"(TRADE_DATE='{day:%Y-%m-%d}')", "BILLBOARD_NET_AMT")
    org = {str(x.get("SECURITY_CODE")): _float(x.get("NET_BUY_AMT")) for x in _em_rows("RPT_ORGANIZATION_TRADE_DETAILS", f"(TRADE_DATE='{day:%Y-%m-%d}')", "NET_BUY_AMT")}
    out: dict[str, dict] = {}
    for x in rows:
        code = str(x.get("SECURITY_CODE") or "")
        if not code:
            continue
        row = out.setdefault(code, {"code": code, "name": x.get("SECURITY_NAME_ABBR") or "", "pct": _pct(x.get("CHANGE_RATE")),
                                    "close": _num(x.get("CLOSE_PRICE")), "turnover_rate": _pct(x.get("TURNOVERRATE")),
                                    "net": _float(x.get("BILLBOARD_NET_AMT")), "buy": _float(x.get("BILLBOARD_BUY_AMT")),
                                    "sell": _float(x.get("BILLBOARD_SELL_AMT")), "org_net": org.get(code), "reasons": []})
        if (why := x.get("EXPLANATION")) and why not in row["reasons"]:
            row["reasons"].append(why)
    return sorted(out.values(), key=lambda r: r["net"] or 0, reverse=True)


def _em_rows(report: str, filt: str, sort: str, size: int = 500) -> list[dict]:
    r = _get(EM_DATA, headers=EM_HEADERS, reportName=report, columns="ALL", sortColumns=sort, sortTypes=-1, pageSize=size, pageNumber=1, filter=filt)
    return ((r.json().get("result") or {}).get("data")) or []


def em_org_trades(code: str) -> list[tuple[date, float]]:
    """Days the share was on the list with institution seats, newest first: (day, institutions' net buy)."""
    rows = _em_rows("RPT_ORGANIZATION_TRADE_DETAILS", f'(SECURITY_CODE="{code}")', "TRADE_DATE", 30)
    return [(date.fromisoformat(str(x["TRADE_DATE"])[:10]), v) for x in rows if (v := _float(x.get("NET_BUY_AMT"))) is not None]


def em_stock_margin(code: str) -> dict[date, float]:
    """A share's financing balance (yuan) for about the last year and a quarter."""
    return _em_data("RPTA_WEB_RZRQ_GGMX", "DATE", "RZYE", today_cn() - timedelta(days=455), pages=2,
                    extra=f'(SCODE="{code}")')


# Intraday move types (Eastmoney 盘口异动), by the site's numbers.
MOVE_TYPES = {8201: "火箭发射", 8202: "快速反弹", 8193: "大笔买入", 8194: "大笔卖出", 64: "有大买盘", 128: "有大卖盘", 8203: "高台跳水",
              8204: "加速下跌", 4: "封涨停板", 8: "封跌停板", 16: "打开涨停板", 32: "打开跌停板"}


def em_stock_changes(pages: int = 1, size: int = 1000) -> list[dict]:
    """Today's intraday moves across the market, newest first: {time HH:MM:SS, code, name, kind, price, pct}."""
    out = []
    for page in range(pages):
        r = _get("https://push2ex.eastmoney.com/getAllStockChanges", type=",".join(map(str, MOVE_TYPES)), pageindex=page, pagesize=size,
                 ut=EM_EX_UT, dpt="wzchanges")
        rows = ((r.json().get("data") or {}).get("allstock")) or []
        for x in rows:
            tm = str(_int(x.get("tm")) or 0).zfill(6)
            info = str(x.get("i") or "").split(",")
            kind = _int(x.get("t"))
            if kind not in MOVE_TYPES:
                continue
            out.append({"time": f"{tm[:2]}:{tm[2:4]}:{tm[4:]}", "code": str(x.get("c") or ""), "name": x.get("n") or "", "kind": kind,
                        "price": _num(info[0]) if info else None, "pct": _float(info[-1]) if len(info) > 1 else None})
        if len(rows) < size:
            break
    return out


# ------------------------------------------------------------------ fast news (7x24)
# Each item: {id, at (Beijing, "YYYY-MM-DD HH:MM:SS"), title, body, stocks: [A-share codes], boards: [BK codes]}.
# The stocks and boards are the ones the site itself tagged, not guessed from the text.

def em_news(pages: int = 1, size: int = 100) -> list[dict]:
    out, end = [], ""
    for _ in range(pages):
        r = _get("https://np-listapi.eastmoney.com/comm/web/getFastNewsList", client="web", biz="web_724", fastColumn=102,
                 sortEnd=end, pageSize=size, req_trace=str(int(time.time() * 1000)))
        data = r.json().get("data") or {}
        for x in data.get("fastNewsList") or []:
            tags = [str(t) for t in x.get("stockList") or []]
            out.append({
                "id": f"em:{x.get('code')}",
                "at": x.get("showTime") or "",
                "title": x.get("title") or "",
                "body": x.get("summary") or "",
                "stocks": [t.split(".", 1)[1] for t in tags if t.split(".", 1)[0] in ("0", "1") and len(t.split(".", 1)[1]) == 6],
                "boards": [t.split(".", 1)[1] for t in tags if t.startswith("90.")],
                "source": "东方财富",
            })
        end = data.get("sortEnd") or ""
        if not end:
            break
    return out


def sina_news(pages: int = 1, size: int = 100) -> list[dict]:
    """Fallback. Sina tags shares as market + symbol; only A shares are kept, boards are not tagged."""
    out = []
    for page in range(1, pages + 1):
        r = _get("https://zhibo.sina.com.cn/api/zhibo/feed", page=page, page_size=size, zhibo_id=152)
        for x in ((((r.json().get("result") or {}).get("data") or {}).get("feed") or {}).get("list") or []):
            try:
                ext = json.loads(x.get("ext") or "{}")
            except ValueError:
                ext = {}
            text = re.sub(r"<[^>]+>", "", x.get("rich_text") or "")
            m = re.match(r"【(.+?)】(.*)", text, re.S)
            stocks = [str(t.get("symbol", ""))[-6:] for t in ext.get("stocks") or [] if t.get("market") in ("cn", "sh", "sz")]
            out.append({"id": f"sina:{x.get('id')}", "at": x.get("create_time") or "", "title": m[1] if m else text[:40],
                        "body": text, "stocks": [c for c in stocks if c.isdigit() and len(c) == 6], "boards": [], "source": "新浪"})
    return out


SINA_FENLEI = {"l2": 0, "concept": 1}  # Sina's own industries (about 50) and its concept boards
SINA_FLOW_URL = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk"


def sina_boards(level: str, top: int | None = None, ascending: bool = False) -> list[dict]:
    """Sina's industry and concept boards with today's change and net inflow, from its money-flow list. Its
    industries are not the Shenwan-style tree Eastmoney uses, so this stands in only for l2 and concepts,
    never for l1 (whose daily changes are saved for the rotation chart and must stay one classification).
    Its inflow counts all orders, not only large ones, so it is a different measure from Eastmoney's."""
    if level not in SINA_FENLEI:
        return []
    rows: list = []
    for page in range(1, 6):
        r = _get(SINA_FLOW_URL, headers={**HEADERS, "Referer": "https://vip.stock.finance.sina.com.cn/moneyflow/"},
                 page=page, num=100, sort="netamount", asc=0, fenlei=SINA_FENLEI[level])
        part = parse_sina_json(r.content)
        rows += part
        if len(part) < 100:
            break
    return parse_sina_boards(rows, top, ascending)


def parse_sina_json(content: bytes) -> list:
    """Sina's json_v2 lists: strict JSON or JavaScript with bare keys, in UTF-8 or GBK; `null` when empty."""
    text = ""
    for enc in ("utf-8", "gb18030"):
        try:
            text = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    text = text.strip()
    if not text or text == "null":
        return []
    try:
        data = json.loads(text)
    except ValueError:
        data = json.loads(re.sub(r'([{,])\s*([A-Za-z_]\w*)\s*:', r'\1"\2":', text))
    return data if isinstance(data, list) else []


def parse_sina_boards(rows: list, top: int | None = None, ascending: bool = False) -> list[dict]:
    """[{category, name, avg_changeratio (a fraction), netamount (yuan), ts_name, ts_changeratio}, ...]"""
    out = []
    for x in rows:
        if not isinstance(x, dict) or (pct := _float(x.get("avg_changeratio"))) is None or not x.get("category"):
            continue
        out.append({"code": str(x["category"]), "name": x.get("name") or "", "pct": pct, "inflow": _float(x.get("netamount")),
                    "inflow5": None, "inflow10": None, "up": None, "down": None,
                    "leader": x.get("ts_name") or None, "leader_pct": _float(x.get("ts_changeratio")), "source": "新浪"})
    out.sort(key=lambda b: b["pct"], reverse=not ascending)
    return out[:top] if top is not None else out


def em_board_history(code: str, days: int) -> list[tuple[date, float]]:
    """A board's daily change for the last `days` trading days."""
    r = _get("https://push2his.eastmoney.com/api/qt/stock/kline/get", secid=f"90.{code}", fields1="f1", fields2="f51,f53,f59", klt=101, fqt=0, end="20500101", lmt=days)
    out = []
    for row in ((r.json().get("data") or {}).get("klines") or []):
        parts = str(row).split(",")
        if len(parts) >= 3 and (p := _pct(parts[2])) is not None:
            out.append((date.fromisoformat(parts[0]), p))
    return out


def em_industries(codes: list[str]) -> dict[str, str]:
    """Each share's second-level industry name, as used by the l2 boards."""
    if not codes:
        return {}
    secids = ",".join(f"{1 if market_of(c) == 'sh' else 0}.{c}" for c in codes)
    r = _em("/api/qt/ulist.np/get", delayed_ok=True, fltt=2, invt=2, fields="f12,f100", secids=secids)
    return {str(x.get("f12")): x["f100"] for x in ((r.json().get("data") or {}).get("diff") or []) if x.get("f100") not in (None, "", "-")}


# ------------------------------------------------------------------ market environment (daily series)
# Every function returns {date: value} from `start` on. CSI 300's P/E and closes come from the index
# company itself; 10-year yield and the market's margin balance from Eastmoney's data centre, which pages.

EM_DATA = "https://datacenter-web.eastmoney.com/api/data/v1/get"


def csindex_perf(code: str, start: date, field: str) -> dict[date, float]:
    """field: close, peg (the index's P/E) or tradingValue (turnover, 亿元)."""
    r = _get("https://www.csindex.com.cn/csindex-home/perf/index-perf", indexCode=code, startDate=f"{start:%Y%m%d}", endDate=f"{today_cn():%Y%m%d}")
    out = {}
    for row in r.json().get("data") or []:
        v = _num(row.get(field))
        if v is not None:
            out[date(int(row["tradeDate"][:4]), int(row["tradeDate"][4:6]), int(row["tradeDate"][6:8]))] = v
    return out


def _em_data(report: str, date_col: str, value_col: str, start: date, pages: int = 20, extra: str = "") -> dict[date, float]:
    out: dict[date, float] = {}
    for page in range(1, pages + 1):
        r = _get(EM_DATA, headers=EM_HEADERS, reportName=report, columns=f"{date_col},{value_col}", sortColumns=date_col, sortTypes=-1,
                 pageSize=500, pageNumber=page, filter=f"({date_col}>='{start:%Y-%m-%d}'){extra}")
        res = r.json().get("result") or {}
        for row in res.get("data") or []:
            v = _float(row.get(value_col))
            if v is not None:
                out[date.fromisoformat(str(row[date_col])[:10])] = v
        if page >= (res.get("pages") or 0):
            break
    return out


# Columns of RPTA_WEB_TREASURYYIELD: EMM00588704 / 166462 / 166466 / 166469 = China 2 / 5 / 10 / 30 years,
# EMG00001306 / 1308 / 1310 / 1312 = US 2 / 5 / 10 / 30 years (percent).
BOND_CN10, BOND_US10 = "EMM00166466", "EMG00001310"


def em_treasury(column: str, start: date) -> dict[date, float]:
    return _em_data("RPTA_WEB_TREASURYYIELD", "SOLAR_DATE", column, start)


def em_margin(column: str, start: date) -> dict[date, float]:
    """The whole A-share market's margin summary: RZYE financing balance (yuan), RZYEZB financing balance /
    float market value (percent), LTSZ float market value (yuan)."""
    return _em_data("RPTA_RZRQ_LSHJ", "DIM_DATE", column, start)


ENV_SERIES = {
    "hs300_pe": lambda start: csindex_perf("000300", start, "peg"),
    "hs300": lambda start: csindex_perf("000300", start, "close"),
    "all_pe": lambda start: csindex_perf("000985", start, "peg"),  # 中证全指: the whole market
    "all_amount": lambda start: {d: v * 1e8 for d, v in csindex_perf("000985", start, "tradingValue").items()},
    "cyb": lambda start: tencent_daily("399006", start, today_cn()) or eastmoney_daily("399006", start, today_cn()),
    "bond_cn10": lambda start: em_treasury(BOND_CN10, start),
    "bond_us10": lambda start: em_treasury(BOND_US10, start),
    "margin": lambda start: em_margin("RZYE", start),
    "margin_share": lambda start: em_margin("RZYEZB", start),
    "float_mv": lambda start: em_margin("LTSZ", start),
}


# ------------------------------------------------------------------ chain

class Source:
    def __init__(self, name: str, fn: Callable):
        self.name, self.fn = name, fn
        self.fails = 0
        self.paused_until = 0.0
        self.last_ok: str | None = None
        self.last_error: str | None = None

    def status(self) -> dict:
        paused = self.paused_until > time.monotonic()
        return {"name": self.name, "ok_at": self.last_ok, "error": self.last_error, "paused": paused}


class Chain:
    """Try sources in order. A source that raises three times in a row is skipped for `cooldown` seconds.
    An empty answer is not a failure (the code may simply not exist there); the next source is tried."""

    def __init__(self, sources: list[Source], cooldown: float = 600.0):
        self.sources = sources
        self.cooldown = cooldown

    def __call__(self, *args):
        for s in self.sources:
            if s.paused_until > time.monotonic():
                continue
            try:
                res = s.fn(*args)
            except Exception as exc:  # network, block, or a changed response
                s.fails += 1
                s.last_error = f"{type(exc).__name__}: {str(exc)[:120]}"
                if s.fails >= 3:
                    s.paused_until = time.monotonic() + self.cooldown
                    s.fails = 0
                    log.warning("source %s paused for %ss: %s", s.name, self.cooldown, s.last_error)
                continue
            s.fails = 0
            if res:
                s.last_ok = now_cn().isoformat(timespec="seconds")
                s.last_error = None
                return res
        return {}

    def status(self) -> list[dict]:
        return [s.status() for s in self.sources]


def daily_chain() -> Chain:
    return Chain([Source("腾讯", tencent_daily), Source("新浪", sina_daily), Source("东方财富", eastmoney_daily)])


def quote_chain() -> Chain:
    return Chain([Source("东方财富", eastmoney_quotes), Source("腾讯", tencent_quotes)], cooldown=120.0)


def index_chain() -> Chain:
    return Chain([Source("东方财富", em_indices), Source("腾讯", tencent_indices)], cooldown=120.0)


def market_chains() -> dict[str, Chain]:
    """One chain per market-wide question. Boards fall back to Sina (l2 and concepts only); the rest have a single public source."""
    return {
        "distribution": Chain([Source("东方财富", em_distribution)], cooldown=120.0),
        "pool": Chain([Source("东方财富", em_limit_pool)], cooldown=120.0),
        "boards": Chain([Source("东方财富", em_boards), Source("新浪", sina_boards)], cooldown=120.0),
        "board_history": Chain([Source("东方财富", em_board_history)]),
        "industries": Chain([Source("东方财富", em_industries)]),
        "env": Chain([Source("中证指数 / 东方财富", lambda key, start: ENV_SERIES[key](start))]),
        "turnover_history": Chain([Source("东方财富", em_turnover_history)]),
        "board_flow": Chain([Source("东方财富", em_board_flow)]),
        "global": Chain([Source("腾讯", tencent_global)]),
        "global_more": Chain([Source("东方财富", em_global)]),
        "board_names": Chain([Source("东方财富", em_board_names)]),
        "news": Chain([Source("东方财富", em_news), Source("新浪", sina_news)]),
        "billboard": Chain([Source("东方财富", em_billboard)]),
        "moves": Chain([Source("东方财富", em_stock_changes)]),
        "stock_margin": Chain([Source("东方财富", em_stock_margin)]),
        "org_trades": Chain([Source("东方财富", em_org_trades)]),
    }
