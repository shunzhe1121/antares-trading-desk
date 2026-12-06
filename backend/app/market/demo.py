"""Demo mode: a made-up market and a made-up trader, so anyone can see every page without a broker export
or internet access (ANTARES_MARKET_PROVIDER=demo). Everything is generated from fixed seeds relative to
today, so the demo looks alive on any day and the same on every run. No real account is behind it."""
from __future__ import annotations

import hashlib
import math
import random
from datetime import date, datetime, timedelta
from ..clock import now_cn, today_cn

# Large, widely held names, so the demo reads naturally; prices and moves are invented.
STOCKS = {
    "600519": ("贵州茅台", 1520.0, "白酒Ⅱ"),
    "300750": ("宁德时代", 205.0, "电池"),
    "601318": ("中国平安", 48.0, "保险Ⅱ"),
    "000858": ("五粮液", 142.0, "白酒Ⅱ"),
    "002594": ("比亚迪", 265.0, "乘用车"),
    "688981": ("中芯国际", 58.0, "半导体"),
    "600036": ("招商银行", 34.0, "股份制银行Ⅱ"),
    "000333": ("美的集团", 66.0, "白色家电"),
    "510300": ("沪深300ETF", 3.90, ""),
}
INDICES = {"000001": ("上证指数", 3320.0), "399001": ("深证成指", 10450.0), "399006": ("创业板指", 2140.0),
           "000688": ("科创50", 980.0), "000300": ("沪深300", 3910.0)}
L1 = ["农林牧渔", "基础化工", "钢铁", "有色金属", "电子", "汽车", "家用电器", "食品饮料", "纺织服饰", "轻工制造", "医药生物",
      "公用事业", "交通运输", "房地产", "商贸零售", "社会服务", "银行", "非银金融", "建筑材料", "建筑装饰", "电力设备", "机械设备",
      "国防军工", "计算机", "传媒", "通信", "煤炭", "石油石化", "环保", "美容护理", "综合"]
L2_EXTRA = ["软件开发", "通信设备", "光学光电子", "化学制药", "医疗器械", "证券Ⅱ", "电网设备", "工程机械", "游戏Ⅱ", "军工电子Ⅱ",
            "能源金属", "工业金属", "汽车零部件", "IT服务Ⅱ", "消费电子", "元件"]
CONCEPTS = ["人形机器人", "算力租赁", "固态电池", "低空经济", "CPO", "商业航天", "数据要素", "智能驾驶", "创新药", "华为鸿蒙",
            "国企改革", "高股息", "存储芯片", "AI眼镜", "可控核聚变", "跨境支付", "并购重组", "量子科技", "光刻机", "稀土永磁"]
# Invented company names for the limit-up ladders (two syllables + a trade).
_HEAD = "辰星澜曜岚屿栖朔砚霁弈汀珩璟岱溯骁昀"
_TAIL = "光微芯拓衡联泰川华科远图"
_TRADE = ["科技", "电子", "智能", "股份", "材料", "精工", "信息", "医药"]

HISTORY_DAYS = 560


def _rng(*key) -> random.Random:
    return random.Random(int(hashlib.sha256("|".join(map(str, key)).encode()).hexdigest()[:12], 16))


def weekdays(start: date, end: date) -> list[date]:
    out, d = [], start
    while d <= end:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def _market_factor(days: list[date]) -> dict[date, float]:
    """The whole market's daily move: a slow cycle (a rally, a slide, a recovery) plus noise."""
    r = _rng("market")
    out = {}
    for i, d in enumerate(days):
        drift = 0.0009 * math.sin(i / 55.0) + 0.0002
        out[d] = drift + r.gauss(0, 0.0095)
    return out


class DemoMarket:
    """Daily closes for every demo code, ending on the latest weekday; the last day is 'today' while the
    market is open, so its move doubles as the live quote."""

    def __init__(self, today: date | None = None):
        self.today = today or today_cn()
        self.days = weekdays(self.today - timedelta(days=HISTORY_DAYS), self.today)
        self.factor = _market_factor(self.days)
        self.closes: dict[str, dict[date, float]] = {}
        for code, (_, last, _) in STOCKS.items():
            self.closes[code] = self._walk(code, last, beta=0.85 if code == "510300" else 1.15, vol=0.004 if code == "510300" else 0.017)
        self.index_closes = {code: self._walk(code, last, beta=1.0, vol=0.003) for code, (_, last) in INDICES.items()}

    def _walk(self, code: str, last: float, beta: float, vol: float) -> dict[date, float]:
        r = _rng("walk", code)
        rets = [beta * self.factor[d] + r.gauss(0, vol) for d in self.days]
        # Built backwards from today's price so the demo always shows familiar price levels.
        out, p = {}, last
        for d, ret in zip(reversed(self.days), reversed(rets)):
            out[d] = round(p, 2 if p > 10 else 3)
            p = p / (1 + ret)
        return out

    def last_two(self, series: dict[date, float]) -> tuple[float, float]:
        return series[self.days[-1]], series[self.days[-2]]


class DemoProvider:
    """MarketProvider over DemoMarket. Market-wide numbers are invented per day but stay put within a day."""

    name = "demo"

    def __init__(self, today: date | None = None):
        self.m = DemoMarket(today)

    # ------------------------------------------------------------ prices
    def quotes(self, codes):
        out = {}
        for c in codes:
            if c in self.m.closes:
                p, pc = self.m.last_two(self.m.closes[c])
                out[c] = {"price": p, "prev_close": pc, "pct": p / pc - 1, "name": STOCKS[c][0]}
        return out

    def daily_closes(self, code, start, end):
        return {d: p for d, p in self.m.closes.get(code, {}).items() if start <= d <= end}

    def trading_days(self, start, end):
        return [d for d in self.m.days if start <= d <= end]

    def code_by_name(self):
        return {name: code for code, (name, _, _) in STOCKS.items()}

    def status(self):
        ok = datetime.now().isoformat(timespec="seconds")
        row = {"name": "演示数据", "ok_at": ok, "error": None, "paused": False}
        return {"daily": [row], "quotes": [row], "calendar": [row], "market": [row]}

    # ------------------------------------------------------------ market-wide
    def _day_move(self, day: date) -> float:
        return self.m.factor.get(day, 0.0)

    def indices(self):
        day = self.m.days[-1]
        out = []
        for code, (name, _) in INDICES.items():
            p, pc = self.m.last_two(self.m.index_closes[code])
            out.append({"code": code, "name": name, "price": p, "pct": p / pc - 1})
        up = int(2600 + self._day_move(day) * 90000)
        up = max(400, min(4800, up))
        flat = 120
        return {"indices": out, "breadth": {"up": up, "down": 5300 - up - flat, "flat": flat},
                "turnover": 1.05e12 + _rng("turnover", day).uniform(-1.5e11, 2.5e11), "source": "演示数据"}

    def turnover_history(self, start, end):
        return {d: 1.05e12 + _rng("turnover", d).uniform(-1.5e11, 2.5e11) for d in self.m.days if start <= d <= end}

    def distribution(self):
        day = self.m.days[-1]
        b = self.indices()["breadth"]
        r = _rng("dist", day)
        zt = len(self.limit_pool("zt", day))
        dt = len(self.limit_pool("dt", day))
        out = {11: zt, -11: dt, 0: b["flat"]}
        for side, total, sign in (("up", b["up"] - zt, 1), ("down", b["down"] - dt, -1)):
            weights = [math.exp(-k / 2.6) * r.uniform(0.8, 1.2) for k in range(1, 11)]
            s = sum(weights)
            for k, w in zip(range(1, 11), weights):
                out[sign * k] = int(total * w / s)
        return out

    def limit_pool(self, kind, day):
        if day not in self.factor_days:
            return []
        r = _rng("pool", kind, day)
        move = self._day_move(day)
        base = {"zt": 62 + move * 2200, "dt": 9 - move * 900, "zb": 21}[kind]
        n = max(1 if kind == "zt" else 0, int(base + r.uniform(-8, 8)))
        hot = r.sample(L1, 5)
        out = []
        for i in range(n):
            name = r.choice(_HEAD) + r.choice(_TAIL) + r.choice(_TRADE)
            code = f"{r.choice(['60', '00', '30'])}{r.randint(1000, 9999)}"
            streak = 1
            if kind == "zt":
                x = r.random()
                streak = 1 if x < 0.72 else 2 if x < 0.88 else 3 if x < 0.95 else r.randint(4, 7)
            out.append({"code": code, "name": name, "pct": 0.1 if kind == "zt" else -0.1 if kind == "dt" else 0.06,
                        "streak": streak if kind == "zt" else 0, "industry": r.choice(hot) if r.random() < 0.6 else r.choice(L1),
                        "first_seal": 93000 + i * 300, "breaks": 0})
        return out

    @property
    def factor_days(self) -> set[date]:
        return set(self.m.days)

    def _board_pct(self, name: str, day: date) -> float:
        return round(self._day_move(day) * 1.1 + _rng("board", name, day).gauss(0, 0.011), 4)

    def boards(self, level, top=None, ascending=False):
        day = self.m.days[-1]
        names = {"l1": L1, "l2": sorted({v[2] for v in STOCKS.values() if v[2]} | set(L2_EXTRA)), "concept": CONCEPTS}[level]
        out = []
        for i, name in enumerate(names):
            pct = self._board_pct(name, day)
            r = _rng("boardinfo", name, day)
            out.append({"code": f"BK9{ {'l1': 1, 'l2': 2, 'concept': 3}[level] }{i:02d}", "name": name, "pct": pct,
                        "inflow": (f := r.gauss(0, 8e8)), "inflow5": f * 2.4 + r.gauss(0, 1.5e9), "inflow10": f * 3.5 + r.gauss(0, 3e9), "up": r.randint(5, 60), "down": r.randint(5, 60), "leader": None, "leader_pct": None})
        out.sort(key=lambda b: b["pct"], reverse=not ascending)
        return out[:top] if top is not None else out

    def board_history(self, code, days):
        name = next((b["name"] for lv in ("l1", "l2", "concept") for b in self.boards(lv) if b["code"] == code), None)
        if name is None:
            return []
        return [(d, self._board_pct(name, d)) for d in self.m.days[-days:]]

    def industries(self, codes):
        return {c: STOCKS[c][2] for c in codes if c in STOCKS and STOCKS[c][2]}

    def board_flow(self, code):
        """A random walk ending at the board's inflow for the day."""
        board = next((b for lv in ("l1", "l2", "concept") for b in self.boards(lv) if b["code"] == code), None)
        if board is None:
            return []
        r = _rng("flow", code, self.m.days[-1])
        times = [f"{h:02d}:{m:02d}" for h, m in [(9, 30 + i) for i in range(1, 30)] + [(10 + i // 60, i % 60) for i in range(0, 90)]
                 + [(13 + i // 60, i % 60) for i in range(1, 121)]]
        walk, v = [], 0.0
        for _ in times:
            v += r.gauss(0, abs(board["inflow"]) / 25 + 2e7)
            walk.append(v)
        shift = board["inflow"] - walk[-1]
        return [(t, round(w + shift * (i + 1) / len(walk), 0)) for i, (t, w) in enumerate(zip(times, walk))]

    def billboard(self, day):
        """A dozen invented listings: a few of the demo's shares, the rest invented names."""
        if day not in self.factor_days:
            return []
        r = _rng("billboard", day)
        reasons = ["日涨幅偏离值达到7%的前5只证券", "日换手率达到20%的前5只证券", "连续三个交易日内，涨幅偏离值累计达到20%的证券", "日跌幅偏离值达到7%的前5只证券"]
        out = []
        for i in range(12):
            if i < 3:
                code, (name, _, _) = r.choice(list(STOCKS.items()))
            else:
                name, code = r.choice(_HEAD) + r.choice(_TAIL) + r.choice(_TRADE), f"{r.choice(['60', '00', '30'])}{r.randint(1000, 9999)}"
            net = r.gauss(5e7, 1.5e8)
            out.append({"code": code, "name": name, "pct": round(r.uniform(-0.1, 0.2), 4), "close": round(r.uniform(5, 80), 2),
                        "turnover_rate": round(r.uniform(0.05, 0.4), 4), "net": net, "buy": abs(net) * 3, "sell": abs(net) * 3 - net,
                        "org_net": r.choice([None, r.gauss(0, 8e7)]), "reasons": [r.choice(reasons)]})
        return sorted({o["code"]: o for o in out}.values(), key=lambda o: o["net"], reverse=True)

    def moves(self, pages=1):
        """Invented intraday moves through the latest session, the demo's own shares among them."""
        day = self.m.days[-1]
        r = _rng("moves", day)
        names = list(STOCKS.items())
        out = []
        for i in range(160):
            h, m = r.choice([(9, r.randint(30, 59)), (10, r.randint(0, 59)), (11, r.randint(0, 29)), (13, r.randint(0, 59)), (14, r.randint(0, 59))])
            code, (name, _, _) = r.choice(names)
            kind = r.choice([8201, 8202, 8193, 8194, 64, 128, 8203, 8204, 4, 16])
            out.append({"time": f"{h:02d}:{m:02d}:{r.randint(0, 59):02d}", "code": code, "name": name, "kind": kind,
                        "price": None, "pct": round(r.uniform(-0.06, 0.08), 4)})
        return sorted(out, key=lambda x: x["time"], reverse=True)

    def stock_margin(self, code):
        r = _rng("stock_margin", code)
        v, out = r.uniform(5e8, 5e9), {}
        for d in self.m.days[-260:]:
            v *= 1 + r.gauss(0.001, 0.02)
            out[d] = v
        return out

    def org_trades(self, code):
        r = _rng("org", code)
        return [(d, r.gauss(0, 5e7)) for d in self.m.days[-30:] if r.random() < 0.08][::-1]

    def board_names(self, codes):
        names = {b["code"]: b["name"] for lv in ("l1", "l2", "concept") for b in self.boards(lv)}
        return {c: names[c] for c in codes if c in names}

    def global_quotes(self):
        r = _rng("global", self.m.days[-1])
        base = [("100.SPX", "标普500", 6100), ("100.NDX", "纳斯达克", 21500), ("100.DJIA", "道琼斯", 44000), ("100.HSI", "恒生指数", 21000),
                ("104.CN00Y", "A50期指", 13400), ("102.CL00Y", "原油", 71.5), ("101.GC00Y", "黄金", 2650), ("133.USDCNH", "离岸人民币", 7.21),
                ("100.N225", "日经225", 39000), ("100.KS11", "韩国综指", 2550)]
        return [{"code": c, "name": n, "price": round(p * (1 + (m := r.gauss(0, 0.009))), 4 if p < 10 else 2), "pct": m,
                 "at": f"{self.m.days[-1].isoformat()} 15:00"} for c, n, p in base]

    def news(self, pages=1):
        """Invented headlines about the demo's own shares and boards, a few per hour over the last days."""
        out = []
        boards = self.boards("l1")
        names = list(STOCKS.items())
        templates = ["{n}公告：拟回购公司股份，金额不超过{v}亿元", "{n}：前三季度营收同比增长{p}%", "{b}板块午后走强，多股涨超5%",
                     "{n}获{k}家机构调研", "{b}板块资金净流入居前", "{n}股东拟减持不超过{p2}%股份", "统计局：{m}月CPI同比上涨{c}%",
                     "央行开展{v}00亿元逆回购操作", "{n}子公司签订重大合同，金额{v}亿元"]
        now = now_cn().replace(tzinfo=None, second=0, microsecond=0)
        for back in range(5):  # the last five days up to now, news comes on weekends too
            d = (now - timedelta(days=back)).date()
            r = _rng("news", d)
            for i in range(r.randint(18, 28)):
                code, (name, _, _) = r.choice(names)
                b = r.choice(boards)
                tpl = r.choice(templates)
                title = tpl.format(n=name, b=b["name"], v=r.randint(1, 30), p=r.randint(3, 60), k=r.randint(20, 120), p2=r.randint(1, 3),
                                   m=r.randint(1, 12), c=round(r.uniform(-0.5, 1.5), 1))
                hh, mm = r.randint(7, 22), r.randint(0, 59)
                if datetime(d.year, d.month, d.day, hh, mm) > now:
                    continue
                out.append({"id": f"demo:{d.isoformat()}:{i}", "at": f"{d.isoformat()} {hh:02d}:{mm:02d}:00", "title": title,
                            "body": f"【{title}】这是演示数据里编出来的快讯。", "stocks": [code] if "{n}" in tpl else [],
                            "boards": [b["code"]] if "{b}" in tpl else [], "source": "演示数据"})
        out.sort(key=lambda x: x["at"], reverse=True)
        return out

    def env_series(self, key, start):
        """Invented environment series over the demo's days: valuation and yield drift slowly, the margin
        balance follows the market, ChiNext and CSI 300 are the demo's own index walks."""
        if key in ("cyb", "hs300"):
            series = self.m.index_closes["399006" if key == "cyb" else "000300"]
            return {d: v for d, v in series.items() if d >= start}
        r = _rng("env", key)
        start_v = {"hs300_pe": 12.5, "all_pe": 17.0, "bond_cn10": 1.9, "bond_us10": 4.3, "margin": 1.85e12, "margin_share": 2.3,
                   "float_mv": 8.0e13, "all_amount": 1.0e12}
        out, v = {}, start_v[key]
        for d in self.m.days:
            move = self._day_move(d)
            if key in ("hs300_pe", "all_pe", "float_mv"):
                v *= 1 + move + r.gauss(0, 0.002)
            elif key in ("bond_cn10", "bond_us10"):
                v = max(0.8, v + r.gauss(0, 0.01) - move * 0.5)
            elif key == "all_amount":
                v = max(4e11, v * (1 + move * 3 + r.gauss(0, 0.06)) * 0.97 + 1e12 * 0.03)
            else:
                v *= 1 + move * 0.8 + r.gauss(0, 0.002)
            if d >= start:
                out[d] = round(v, 4)
        return out


# ------------------------------------------------------------ the demo trader

FEE_RATE, STAMP = 0.00025, 0.0005
TRADER_SEED = 9  # picked so the demo's habits read clearly (see demo_rows)


def _fees(amount: float, sell: bool) -> float:
    return round(max(5.0, amount * FEE_RATE) + (amount * STAMP if sell else 0.0), 2)


def demo_rows(market: DemoMarket) -> list:
    """About a year of trading by an invented person with some typical habits: chasing a few strong days,
    adding to losers now and then, cutting winners early. Rounds are opened and closed on daily closes."""
    from ..importers.common import NormalizedRow

    r = _rng("trader", TRADER_SEED)
    codes = [c for c in STOCKS if c != "510300"]
    days = market.days[-260:]
    rows: list = []
    held: dict[str, dict] = {}  # code -> {qty, cost, opened, plan_exit, stop}

    def add(day, kind, code="", qty=0.0, price=0.0, cash=0.0):
        if kind in ("BUY", "SELL"):
            amount = round(qty * price, 2)
            fee = _fees(amount, kind == "SELL")
            cash = -(amount + fee) if kind == "BUY" else amount - fee
            rows.append(NormalizedRow(trade_date=day, kind=kind, code=code, name=STOCKS[code][0], qty=qty, price=price,
                                      amount=amount, fees=fee, cash_delta=round(cash, 2), source="demo", seq=len(rows)))
        else:
            rows.append(NormalizedRow(trade_date=day, kind=kind, amount=abs(cash), cash_delta=cash, source="demo", seq=len(rows)))

    add(days[0], "DEPOSIT", cash=400_000.0)
    deposited_again = False
    peak = 0.0
    for i, d in enumerate(days[1:], start=1):
        px = {c: market.closes[c][d] for c in codes}
        prev = {c: market.closes[c][days[i - 1]] for c in codes}
        mv = sum(h["qty"] * px[c] for c, h in held.items())
        # close or trim
        for c in list(held):
            h = held[c]
            ret = px[c] / (h["cost"] / h["qty"]) - 1
            age = (d - h["opened"]).days
            stop = -0.2 if h["added"] else -0.1  # once averaged down, the stop gets wider
            if ret <= stop or ret >= h["target"] or age >= h["max_age"]:
                add(d, "SELL", c, h["qty"], px[c])
                del held[c]
            elif ret < -0.06 and not h["added"] and r.random() < 0.35:  # the habit the review keeps pointing at
                q = h["qty"] // 200 * 100 or 100
                add(d, "BUY", c, q, px[c])
                h["qty"] += q
                h["cost"] += q * px[c]
                h["added"] = True
            elif ret > 0.07 and h["qty"] >= 400 and r.random() < 0.2:
                q = h["qty"] // 200 * 100
                add(d, "SELL", c, q, px[c])
                h["cost"] *= (h["qty"] - q) / h["qty"]
                h["qty"] -= q
        # open
        if len(held) < 5 and r.random() < 0.15:
            free = [c for c in codes if c not in held]
            chase = r.random() < 0.3
            pick = max(free, key=lambda c: px[c] / prev[c]) if chase else r.choice(free)
            # a chase is bought on an intraday spike, above where the day closes
            price = round(prev[pick] * r.uniform(1.055, 1.075), 2) if chase else px[pick]
            budget = r.uniform(60_000, 110_000)
            q = max(100, int(budget / price / 100) * 100)
            add(d, "BUY", pick, q, price)
            held[pick] = {"qty": q, "cost": q * price, "opened": d, "added": False,
                          "target": r.uniform(0.05, 0.2), "max_age": r.randint(3, 8) if chase else r.randint(10, 70)}
        peak = max(peak, mv)
        if not deposited_again and peak and mv < peak * 0.85 and i > 60:
            add(d, "DEPOSIT", cash=100_000.0)  # topping up during a drawdown, another habit on the review page
            deposited_again = True
        if d.month in (6, 7) and d.day in (8, 9, 10) and "600036" in held:
            add(d, "DIVIDEND", cash=round(held["600036"]["qty"] * 1.97, 2))
    # make sure the desk has something to look at today
    if len(held) < 3:
        for c in [c for c in ("600519", "300750", "601318") if c not in held][: 3 - len(held)]:
            d = days[-6]
            q = max(100, int(90_000 / market.closes[c][d] / 100) * 100)
            add(d, "BUY", c, q, market.closes[c][d])
            held[c] = {"qty": q, "cost": q * market.closes[c][d], "opened": d}
    return rows, held


def seed(s, user, provider: DemoProvider) -> bool:
    """Fill an empty database with the demo trader. Returns False when there is already data."""
    from sqlalchemy import select

    from .. import services
    from ..models import AlertEvent, AlertRule, Plan, Trade

    if s.scalar(select(Trade.id).where(Trade.user_id == user.id).limit(1)):
        return False
    market = provider.m
    rows, held = demo_rows(market)
    services.import_rows(s, user, rows)
    today = market.days[-1]
    mv = sum(h["qty"] * market.closes[c][today] for c, h in held.items())
    services.save_snapshot(s, user, {"as_of": today, "total_asset": mv + 12_000.0, "total_liability": round(mv * 0.2, -3),
                                     "cash": 12_000.0, "source": "demo"})
    services.settings_payload(s, user)  # default rules
    # Plan cards for the current holdings and a share of past rounds, so the "no plan card" tag means something.
    r = _rng("plans")
    first_buy = {}
    for row in rows:
        if row.kind == "BUY":
            first_buy.setdefault((row.code, row.trade_date), row.price)
    for (code, day), price in sorted(first_buy.items(), key=lambda kv: kv[0][1]):
        if day < market.days[-200] or (code not in held and r.random() > 0.45):
            continue
        current = code in held and day >= held[code]["opened"]
        s.add(Plan(user_id=user.id, created_at=datetime.combine(day, datetime.min.time()) + timedelta(hours=2), code=code, buy_price=price,
                   stop_price=round(price * 0.9, 2), target_price=round(price * 1.18, 2), reason="突破平台，量能配合",
                   status="open" if current else "closed"))
        if current:
            s.add(AlertRule(user_id=user.id, kind="PRICE_BELOW", code=code, threshold=round(price * 0.9, 2), note="计划止损：突破平台，量能配合"))
            s.add(AlertRule(user_id=user.id, kind="PRICE_ABOVE", code=code, threshold=round(price * 1.18, 2), note="计划目标价"))
    for back, msg in ((3, "单只股票占净资产 41%，超过 40%"), (9, "今日亏损到净资产 2.1%，到了上限 2%")):
        d = market.days[-back]
        s.add(AlertEvent(user_id=user.id, fired_on=d, fired_at=datetime.combine(d, datetime.min.time()) + timedelta(hours=6, minutes=12),
                         message=msg, pushed=False))
    s.flush()
    return True


def seed_after_prices(s, user, provider: DemoProvider) -> None:
    """Breadth and turnover for the past few weeks (the live sites only give today's), and close reviews
    for the last few trading days with fills; those need cached prices, so this runs after the first price
    refresh. Reviews are the rules version (no model is configured in the demo)."""
    from sqlalchemy import select

    from .. import services
    from ..models import DailyReview, MarketDay, Trade

    for d in provider.m.days[-30:-1]:
        row = s.get(MarketDay, d) or MarketDay(day=d)
        if row.up is None:
            r = _rng("breadth", d)
            row.up = max(400, min(4800, int(2600 + provider._day_move(d) * 90000 + r.uniform(-150, 150))))
            row.flat = 120
            row.down = 5300 - row.up - row.flat
            row.turnover = 1.05e12 + r.uniform(-1.5e11, 2.5e11)
            s.merge(row)
    s.flush()

    if s.scalar(select(DailyReview.id).where(DailyReview.user_id == user.id).limit(1)):
        return
    days = sorted({d for d in s.scalars(select(Trade.trade_date).where(Trade.user_id == user.id, Trade.kind.in_(("BUY", "SELL"))))})[-4:]
    for d in days:
        services.generate_review(s, user, d, use_ai=False)
