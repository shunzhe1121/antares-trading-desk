from datetime import date

from app.engine import leaks
from app.engine.ledger import daily_pnl, replay
from app.engine.benchmark import versus_benchmark

D = [date(2026, 11, d) for d in (20, 23, 24, 25, 26)]


def ev(day, kind, code, qty, price, fees=0.0, name="X"):
    return {"trade_date": day, "trade_time": "", "kind": kind, "code": code, "name": name, "qty": qty, "price": price,
            "amount": qty * price, "fees": fees, "cash_delta": 0.0}


def test_moving_average_cost_fifo_trips_and_add_to_loser():
    events = [
        ev(D[0], "BUY", "A", 100, 10.0),
        ev(D[1], "BUY", "A", 100, 8.0),   # add below avg cost 10 -> loser add
        ev(D[2], "SELL", "A", 150, 12.0),
    ]
    st = replay(events)
    h = st.holdings["A"]
    assert h.qty == 50 and abs(h.avg_cost - 9.0) < 1e-9
    assert abs(sum(r[2] for r in st.realized) - 150 * 3.0) < 1e-9
    assert [t.qty for t in st.round_trips] == [100, 50]  # FIFO: first lot fully, then half of second
    assert st.buys[1].is_add_to_loser
    stats = leaks.add_to_loser(st)
    assert stats["adds_below_cost"] == 1


def test_daily_pnl_matches_price_moves_and_trades():
    prices = {"A": dict(zip(D, [10, 11, 12, 11, 13]))}
    close = lambda c, d: prices.get(c, {}).get(d)
    events = [ev(D[0], "BUY", "A", 100, 10.0), ev(D[2], "SELL", "A", 50, 12.0)]
    rows = daily_pnl(events, D, close)
    pnl = [r["pnl"] for r in rows[1:]]
    # day1: +1*100; day2: +1*100 (sell at close, no extra); day3: -1*50; day4: +2*50
    assert pnl == [100, 100, -50, 100]


def test_benchmark_gets_the_same_money_each_day():
    days = D[:4]
    # held 1000 of market value, then went to cash; the index rose 10% each day
    rows = [{"day": days[0], "mv": 1000.0, "pnl": None}, {"day": days[1], "mv": 1050.0, "pnl": 50.0},
            {"day": days[2], "mv": 0.0, "pnl": -20.0}, {"day": days[3], "mv": 0.0, "pnl": 0.0}]
    px = {days[0]: 1.0, days[1]: 1.1, days[2]: 1.21, days[3]: 1.331}
    out = versus_benchmark(days, rows, lambda c, d: px[d], "B")
    assert out["actual"] == [50.0, 30.0, 30.0]
    # 1000 x 10%, then 1050 x 10%, then nothing while in cash: a deposit or a sale to cash adds nothing
    assert out["benchmark"] == [100.0, 205.0, 205.0]
    assert out["excess"] == -175.0

def test_trade_stats_and_disposition():
    prices = {"A": dict(zip(D, [10, 11, 12, 11, 13])), "L": dict(zip(D, [10, 9, 8, 8, 8]))}
    close = lambda c, d: prices.get(c, {}).get(d)
    events = [
        ev(D[0], "BUY", "A", 100, 10.0), ev(D[0], "BUY", "L", 100, 10.0),
        ev(D[2], "SELL", "A", 100, 12.0),  # sells the winner, keeps the loser
    ]
    st = replay(events)
    stats = leaks.trade_stats(st.campaigns)
    assert stats["overall"]["count"] == 1 and stats["overall"]["win_rate"] == 1.0
    de = leaks.disposition_effect(events, close)
    assert de["pgr"] == 1.0 and de["plr"] == 0.0 and de["disposition"] == 1.0


def test_win_rate_counts_rounds_not_sells():
    # One round: buy 200, sell half at a gain, sell the rest at a loss; net loss. Per sell it would be 1 win in 2.
    events = [ev(D[0], "BUY", "A", 200, 10.0), ev(D[1], "SELL", "A", 100, 11.0), ev(D[3], "SELL", "A", 100, 8.0)]
    stats = leaks.trade_stats(replay(events).campaigns)
    o = stats["overall"]
    assert o["count"] == 1 and o["win_rate"] == 0.0
    assert stats["worst"][0]["closed"] == D[3].isoformat() and stats["worst"][0]["pnl"] < 0
    assert sum(b["count"] for b in stats["by_hold_days"]) == 1


def test_habit_tags_are_counted_per_round_and_priced_against_other_rounds():
    from app.engine import review

    events = [
        ev(D[0], "BUY", "A", 100, 10.0), ev(D[1], "BUY", "A", 100, 8.0),  # averaged down
        ev(D[2], "SELL", "A", 200, 8.5),  # round 1 loses 100
        ev(D[2], "BUY", "B", 100, 10.0), ev(D[3], "SELL", "B", 100, 12.0),  # round 2 wins 200
        ev(D[3], "BUY", "C", 100, 10.0), ev(D[4], "SELL", "C", 100, 11.0),  # round 3 wins 100
        ev(D[4], "SELL", "Z", 100, 5.0),  # a sell with no known cost: kept as a fill, in no round
    ]
    st = replay(events)
    assert len(st.fills) == 8 and st.fills[-1].round_index is None and st.fills[2].cleared
    unknown = review.tag_fills(st.fills, lambda f: None, lambda f: None)
    assert not any("没有计划卡" in t for f in unknown for t in f["tags"])  # before any plan card: not judged
    tagged = review.tag_fills(st.fills, lambda f: None, lambda f: f.code == "C")  # only C had a plan card
    counts = review.round_tags(tagged)
    assert counts[0] == {"补仓": 1, "没有计划卡": 2} and counts[1] == {"没有计划卡": 1} and 2 not in counts
    stats = {x["tag"]: x for x in review.tag_stats(st.campaigns, counts)}
    add = stats["补仓"]
    assert (add["rounds"], add["pnl"], add["other_rounds"], add["other_avg"], add["gap"]) == (1, -100.0, 2, 150.0, -250.0)
    assert stats["没有计划卡"]["rounds"] == 2 and stats["高位买入"]["rounds"] == 0 and stats["高位买入"]["gap"] is None


def test_spot_rows_with_nan_are_treated_as_missing():
    import math

    from app.market.sources import _num, _quote

    assert _num(math.nan) is None and _num(0) is None and _num("-") is None and _num("12.5") == 12.5
    assert _quote(math.nan, 10.0, "停牌股") is None
    q = _quote(11.0, 10.0, "x")
    assert q["price"] == 11.0 and abs(q["pct"] - 0.1) < 1e-9


class _Resp:
    def __init__(self, payload=None, text=None):
        self.payload, self.content = payload, (text or "").encode("gbk")

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def test_history_sources_parse_and_fall_back(monkeypatch):
    from datetime import date

    from app.market import sources

    calls = []

    def fake_get(url, params=None, **kw):
        calls.append(url)
        if "gtimg" in url:
            raise sources.httpx.ConnectError("blocked")
        if "sina" in url:
            assert params["symbol"] == "sz000651"
            return _Resp([{"day": "2026-11-25", "close": "6.40"}, {"day": "2026-11-26", "close": "6.45"}, {"day": "2026-11-27", "close": "0"}])
        raise AssertionError(url)

    monkeypatch.setattr(sources.httpx, "get", fake_get)
    chain = sources.daily_chain()
    got = chain("000651", date(2026, 11, 1), date(2026, 11, 27))
    assert got == {date(2026, 11, 25): 6.40, date(2026, 11, 26): 6.45}
    st = {s["name"]: s for s in chain.status()}
    assert st["腾讯"]["error"].startswith("ConnectError") and st["新浪"]["ok_at"]
    # after three straight failures Tencent is skipped instead of costing a timeout every time
    chain("000651", date(2026, 11, 1), date(2026, 11, 27))
    chain("000651", date(2026, 11, 1), date(2026, 11, 27))
    n = sum("gtimg" in u for u in calls)
    chain("000651", date(2026, 11, 1), date(2026, 11, 27))
    assert sum("gtimg" in u for u in calls) == n == 3


def test_tencent_and_eastmoney_formats(monkeypatch):
    from datetime import date

    from app.market import sources

    def fake_get(url, params=None, **kw):
        if "fqkline" in url:
            assert "param=sh600519,day,2026-11-01,2026-11-27" in url
            return _Resp({"data": {"sh600519": {"day": [["2026-11-26", "1500", "1510.5", "1520", "1490", "100"], ["2026-11-27", "1510", "1505", "1515", "1500", "90", {"nd": "x"}]]}}})
        if "kline/get" in url:
            assert params["secid"] == "0.159920"
            return _Resp({"data": {"klines": ["2026-11-26,0.731", "2026-11-27,0.735"]}})
        if "qt.gtimg" in url:
            return _Resp(text='v_sz000651="51~格力电器~000651~6.45~6.38~6.40";\nv_sh600000="1~停牌~600000~0.00~9.10~0.00";')
        raise AssertionError(url)

    monkeypatch.setattr(sources.httpx, "get", fake_get)
    assert sources.tencent_daily("600519", date(2026, 11, 1), date(2026, 11, 27)) == {date(2026, 11, 26): 1510.5, date(2026, 11, 27): 1505.0}
    assert sources.eastmoney_daily("159920", date(2026, 11, 1), date(2026, 11, 27))[date(2026, 11, 27)] == 0.735
    q = sources.tencent_quotes(["000651", "600000"])
    assert list(q) == ["000651"] and q["000651"]["name"] == "格力电器" and q["000651"]["prev_close"] == 6.38
    assert sources.market_of("830799") == "bj" and sources.market_of("159920") == "sz" and sources.market_of("510300") == "sh"


def test_guarded_provider_gives_up_on_a_hanging_site_and_pauses_it():
    import time as _t
    from datetime import date

    from app.market.provider import GuardedProvider

    class Hanging:
        name = "hang"
        calls = 0

        def daily_closes(self, code, start, end):
            Hanging.calls += 1
            _t.sleep(2)
            return {}

        def quotes(self, codes):
            _t.sleep(2)
            return {}

        def trading_days(self, start, end):
            raise RuntimeError("down")

        def code_by_name(self):
            return {}

    g = GuardedProvider(Hanging(), timeout=0.2, cooldown=60, history_timeout=0.2)
    t0 = _t.monotonic()
    for _ in range(5):
        assert g.daily_closes("600000", date(2026, 1, 1), date(2026, 2, 1)) == {}
    assert Hanging.calls == 3  # paused after three timeouts
    assert g.trading_days(date(2026, 1, 1), date(2026, 2, 1)) == []
    assert _t.monotonic() - t0 < 2.5


def test_first_price_after_a_gap_is_not_booked_as_one_days_profit():
    # "B" was bought before the window and has no closes until the last day (e.g. its history failed to download).
    prices = {"A": dict(zip(D, [10, 11, 12, 11, 13])), "B": {D[-1]: 50.0}}
    close = lambda c, d: prices.get(c, {}).get(d)
    events = [ev(date(2026, 11, 2), "BUY", "B", 1000, 40.0), ev(D[0], "BUY", "A", 100, 10.0)]
    rows = daily_pnl(events, D, close)
    pnl = [r["pnl"] for r in rows[1:]]
    assert pnl == [100, 100, -100, 200]  # only A's moves; B's first price adds nothing
    assert rows[-1]["missing"] == ["B"] and rows[1]["missing"] == ["B"]
    # once B has two closes it counts normally
    prices["B"][date(2026, 11, 27)] = 55.0
    prices["A"][date(2026, 11, 27)] = 13.0
    rows = daily_pnl(events, D + [date(2026, 11, 27)], close)
    assert rows[-1]["pnl"] == 5 * 1000 and rows[-1]["missing"] == []


def test_buying_an_unpriced_stock_costs_only_the_fees():
    close = lambda c, d: None
    events = [ev(D[1], "BUY", "C", 100, 20.0, fees=5.0)]
    rows = daily_pnl(events, D, close)
    assert rows[1]["pnl"] == -5.0 and rows[2]["pnl"] == 0.0


def test_campaigns_follow_a_position_from_open_to_clear():
    events = [
        ev(D[0], "BUY", "A", 100, 10.0, fees=1.0),
        ev(D[1], "BUY", "A", 100, 8.0),  # adds below the 10.01 average
        ev(D[2], "SELL", "A", 100, 12.0),
        ev(D[3], "SELL", "A", 100, 11.0),  # clears: round one closed
        ev(D[4], "BUY", "A", 50, 11.0),  # round two, still open
        ev(D[1], "BUY", "B", 10, 5.0),
    ]
    events.sort(key=lambda e: e["trade_date"])
    st = replay(events)
    a1, b, a2 = st.campaigns
    assert (a1.code, a1.opened, a1.closed, a1.buys, a1.sells, a1.adds_below_cost) == ("A", D[0], D[3], 2, 2, 1)
    assert abs(a1.realized - (1200 + 1100 - 1801)) < 1e-6 and abs(a1.peak_cost - 1801) < 1e-6
    assert a1.last_sell_price == 11.0
    assert b.closed is None and a2.closed is None and a2.opened == D[4]


def test_market_wide_sources_parse_the_sites_formats(monkeypatch):
    from datetime import date

    from app.market import sources

    seen_pages = []

    def fake_get(url, params=None, **kw):
        if "ulist.np" in url and "f104" in params["fields"]:
            rows = [
                {"f2": 3606.49, "f3": 3.73, "f6": 9.3e11, "f12": "000001", "f14": "上证指数", "f104": 2227, "f105": 118, "f106": 11},
                {"f2": 2029.86, "f3": 7.18, "f6": 1.07e12, "f12": "399106", "f14": "深证综指", "f104": 2872, "f105": 64, "f106": 4},
                {"f2": 851.79, "f3": 13.2, "f6": 1.8e10, "f12": "899050", "f14": "北证50", "f104": 357, "f105": 0, "f106": 0},
                {"f2": 2443.96, "f3": 11.61, "f6": 5.5e11, "f12": "399006", "f14": "创业板指", "f104": 1403, "f105": 8, "f106": 0},
            ]
            return _Resp({"data": {"total": 4, "diff": rows}})
        if "ulist.np" in url and "f100" in params["fields"]:
            return _Resp({"data": {"diff": [{"f12": "601318", "f100": "保险Ⅱ"}, {"f12": "600519", "f100": "白酒Ⅱ"}]}})
        if "getTopicZDFenBu" in url:
            return _Resp({"data": {"qdate": 20261127, "fenbu": [{"-1": 71}, {"-11": 0}, {"0": 12}, {"11": 417}, {"10": 1332}]}})
        if "getTopicZTPool" in url:
            assert params["date"] == "20261127"
            pool = [{"c": "000158", "n": "常山北明", "zdp": 10.01, "lbc": 2, "fbt": 92500, "zbc": 0, "hybk": "IT服务Ⅱ"},
                    {"c": "002197", "n": "证通电子", "zdp": 10.07, "lbc": 3, "fbt": 92500, "zbc": 0, "hybk": "计算机设"}]
            return _Resp({"data": {"tc": 2, "qdate": 20261127, "pool": pool}})
        if "clist/get" in url:
            seen_pages.append(params["pn"])
            if params["fs"] == "m:90+s:4":
                total, start = 128, (params["pn"] - 1) * 100
                rows = [{"f12": f"BK{i:04d}", "f14": f"板块{i}", "f3": 5 - i * 0.05, "f62": -1.5e8 if i % 2 else 2e8, "f104": 3, "f105": 1, "f128": "某股", "f136": 10.0}
                        for i in range(start, min(start + 100, total))]
                return _Resp({"data": {"total": total, "diff": rows}})
            rows = [{"f12": "BK1675", "f14": "历史新高", "f3": -2.47, "f62": -1049140768.0, "f104": 0, "f105": 6, "f128": "成都银行", "f136": -1.31},
                    {"f12": "BK1687", "f14": "北上重仓", "f3": "-", "f62": "-", "f104": "-", "f105": "-", "f128": "-", "f136": "-"}]
            return _Resp({"data": {"total": 562, "diff": rows}})
        if "kline/get" in url:
            assert params["secid"] == "90.BK1015"
            return _Resp({"data": {"klines": ["2026-11-26,511.52,0.10", "2026-11-27,551.19,7.76"]}})
        raise AssertionError(url)

    monkeypatch.setattr(sources.httpx, "get", fake_get)
    idx = sources.em_indices()
    assert [i["name"] for i in idx["indices"]] == ["上证指数", "创业板指", "北证50"]
    assert idx["breadth"] == {"up": 2227 + 2872 + 357, "down": 118 + 64, "flat": 15}
    assert abs(idx["turnover"] - (9.3e11 + 1.07e12)) < 1 and abs(idx["indices"][0]["pct"] - 0.0373) < 1e-9

    assert sources.em_distribution() == {-1: 71, -11: 0, 0: 12, 11: 417, 10: 1332}
    zt = sources.em_limit_pool("zt", date(2026, 11, 27))
    assert zt[1] == {"code": "002197", "name": "证通电子", "pct": 0.1007, "streak": 3, "industry": "计算机设", "first_seal": 92500, "breaks": 0}

    l2 = sources.em_boards("l2")
    assert len(l2) == 128 and seen_pages == [1, 2] and l2[1]["inflow"] == -1.5e8
    concept = sources.em_boards("concept", 10, True)
    assert [b["name"] for b in concept] == ["历史新高"]  # boards with no trade yet are skipped
    assert sources.em_board_history("BK1015", 2) == [(date(2026, 11, 26), 0.001), (date(2026, 11, 27), 0.0776)]
    assert sources.em_industries(["601318", "600519"]) == {"601318": "保险Ⅱ", "600519": "白酒Ⅱ"}


def test_limit_summary_distribution_and_rotation():
    from datetime import date

    from app.engine import mood

    zt = [{"code": str(i), "name": f"S{i}", "streak": s, "industry": ind} for i, (s, ind) in enumerate([(1, "电池"), (1, "电池"), (2, "半导体"), (4, "电池"), (2, "通信")])]
    zb = [{"code": "z", "name": "Z", "streak": 0}]
    lim = mood.limit_summary(zt, [], zb)
    assert (lim["zt"], lim["dt"], lim["zb"], lim["max_streak"], lim["first_board"]) == (5, 0, 1, 4, 2)
    assert lim["seal_rate"] == round(5 / 6, 4)
    assert [(r["streak"], r["count"]) for r in lim["ladder"]] == [(4, 1), (2, 2), (1, 2)]
    assert lim["hot_industries"][0] == {"name": "电池", "count": 3}

    dist = mood.distribution({11: 417, -11: 2, 0: 12})
    assert len(dist) == 23 and dist[0]["label"] == "跌停" and dist[-1] == {"key": 11, "label": "涨停", "count": 417}
    assert mood.distribution({}) == []

    d = [date(2026, 11, x) for x in (23, 24, 25, 26, 27)]
    rows = [(x, "电子", 0.02) for x in d] + [(x, "银行", -0.01) for x in d] + [(d[-1], "煤炭", 0.05)]
    rot = mood.rotation(rows, days=3, lead=2)
    assert rot["days"] == ["2026-11-25", "2026-11-26", "2026-11-27"]
    assert [b["name"] for b in rot["boards"]] == ["煤炭", "电子", "银行"]
    assert rot["boards"][0]["pcts"] == [None, None, 0.05]


def test_review_tags_each_fill_and_never_lets_advice_through():
    from app.engine import review

    d0, d1 = date(2026, 11, 25), date(2026, 11, 26)
    events = [
        ev(d0, "BUY", "A", 100, 10.0, name="甲"),
        ev(d1, "BUY", "A", 100, 9.0, name="甲"),  # below cost: an add to a loser
        ev(d1, "BUY", "B", 100, 21.0, name="乙"),  # new, 5% over yesterday's close, no plan
        ev(d1, "SELL", "A", 200, 9.8, name="甲"),  # clears at a gain over the 9.5 average
    ]
    prev = {"A": 9.5, "B": 20.0}
    tagged = review.tag_fills(replay(events).fills, lambda f: prev[f.code], lambda f: f.code == "A")
    fills = [f for f in tagged if f["day"] == d1.isoformat()]
    assert [f["side"] for f in fills] == ["买入", "买入", "卖出"]
    assert fills[0]["tags"] == ["补仓（比成本低 10%）"]
    assert fills[1]["tags"] == ["新开仓", "高位买入（比昨收高 5%）", "没有计划卡"]
    assert fills[2]["tags"] == ["卖出盈利 +3.2%", "清仓"]

    facts = {"pnl": -900.0, "pnl_pct": -0.009, "loss_limit": 1000.0, "fills": fills, "alerts": [], "market": {"up": 1000, "down": 4000, "zt": 20, "dt": 50, "turnover": 8e11},
             "contributions": [{"name": "甲", "pnl": 100.0}, {"name": "乙", "pnl": -1000.0}], "habits": {"add_to_loser_rate": 0.3, "disposition": 0.12}, "history": {"甲": {"rounds": 3, "wins": 1, "pnl": -500.0}}}
    text = review.rule_review(facts)
    for heading in ("### 今天", "### 今天的成交（3 笔）", "### 对照你的规则", "### 习惯", "### 留给你的问题"):
        assert heading in text
    assert "日亏损额度用了 90%" in text and "补仓 1 次，没有计划卡的买入 1 次，高位买入 1 次" in text and "甲 你以前做过 3 轮" in text
    assert review.advice_found(text) == []  # our own text never reads as advice
    qs = review.questions(facts)
    assert len(qs) == 3 and "止损价" in qs[0]

    bad = "建议你逢低加仓。明天大概率会上涨，目标价 12 元。可以考虑减仓。"
    assert set(review.advice_found(bad)) >= {"建议你逢低加仓", "目标价", "可以考虑减仓"} and any("明天" in h for h in review.advice_found(bad))
    assert review.advice_found("你今天卖出了甲，卖出时盈利 3%。补仓发生在成本下方。") == []


def test_llm_client_speaks_both_wire_formats(monkeypatch):
    from app.ai import llm
    from app.connections import LLMConfig

    calls = []

    class R:
        def __init__(self, payload):
            self.payload = payload

        def raise_for_status(self):
            pass

        def json(self):
            return self.payload

    def fake_post(url, headers=None, json=None, timeout=None):
        calls.append((url, headers, json))
        if url.endswith("/v1/messages"):
            return R({"content": [{"type": "text", "text": "复盘 A"}]})
        return R({"choices": [{"message": {"content": "复盘 B"}}]})

    monkeypatch.setattr(llm.httpx, "post", fake_post)
    assert llm.complete(LLMConfig("anthropic", "", "claude-sonnet-5-5", "k"), "sys", "facts") == "复盘 A"
    url, headers, body = calls[-1]
    assert url == "https://api.anthropic.com/v1/messages" and headers["x-api-key"] == "k" and body["system"] == "sys"

    assert llm.complete(LLMConfig("openai", "https://api.deepseek.com/v1/", "deepseek-flash", "k"), "sys", "facts") == "复盘 B"
    url, headers, body = calls[-1]
    assert url == "https://api.deepseek.com/v1/chat/completions" and headers["authorization"] == "Bearer k"
    assert body["messages"][0] == {"role": "system", "content": "sys"}

    assert llm.status(LLMConfig("", "", "m", "k"))["configured"] is False


def test_calendar_comes_from_the_index_bars(monkeypatch):
    from datetime import date

    from app.market import sources

    def fake_get(url, params=None, **kw):
        if "push2his" in url:
            assert params["secid"] == "1.000001"
            return _Resp({"data": {"klines": ["2026-11-26", "2026-11-27"]}})
        raise AssertionError(url)

    monkeypatch.setattr(sources.httpx, "get", fake_get)
    assert sources.calendar_chain()(date(2026, 11, 20), date(2026, 11, 28)) == [date(2026, 11, 26), date(2026, 11, 27)]


def test_reverse_repo_is_a_cash_loan_not_a_sale():
    from datetime import date

    from app.engine.ledger import daily_pnl
    from app.importers.common import is_repo

    assert is_repo("131810") and is_repo("204001") and is_repo("", "Ｒ-001") and is_repo("", "GC001")
    assert not is_repo("002594", "比亚迪") and not is_repo("159920") and not is_repo("600000")

    d0, d1, d2 = date(2026, 4, 29), date(2026, 4, 30), date(2026, 5, 6)
    lend = {**ev(d1, "REPO", "131810", 1540, 100.0, name="Ｒ-001"), "amount": 154000.0, "cash_delta": -154001.54}
    back = {**ev(d2, "REPO", "131810", 1540, 100.0, name="Ｒ-001"), "amount": 154000.0, "cash_delta": 154003.90}
    rows = daily_pnl([lend, back], [d0, d1, d2], lambda c, d: None)
    assert [round(r["pnl"] or 0, 2) for r in rows] == [0.0, -1.54, 3.90]  # the fee, then the interest
    assert all(not r["missing"] for r in rows)


def test_day_pnl_by_stock_adds_up_to_the_day_including_stocks_sold_out():
    from datetime import date

    from app.engine.ledger import daily_pnl, day_pnl_by_code

    d0, d1 = date(2026, 3, 2), date(2026, 3, 3)
    ev = lambda d, k, c, q, p: {"trade_date": d, "trade_time": None, "kind": k, "code": c, "name": c, "qty": q, "price": p, "amount": q * p, "fees": 0.0, "cash_delta": 0.0}  # noqa: E731
    events = [ev(d0, "BUY", "600519", 100, 1500.0), ev(d0, "BUY", "601318", 1000, 48.0),
              ev(d1, "SELL", "601318", 1000, 50.0),  # sold out today, above yesterday's close
              ev(d1, "BUY", "600036", 1000, 34.0)]  # bought today, closes higher
    closes = {("600519", d0): 1500.0, ("600519", d1): 1520.0, ("601318", d0): 49.0, ("601318", d1): 51.0, ("600036", d1): 35.0}
    close = lambda c, d: closes.get((c, d))  # noqa: E731
    parts = day_pnl_by_code(events, d0, d1, close)
    assert parts == {"600519": 2000.0, "601318": 1000.0, "600036": 1000.0}
    assert abs(sum(parts.values()) - daily_pnl(events, [d0, d1], close)[-1]["pnl"]) < 1e-6


def test_disposition_counts_the_same_as_replaying_each_sell_day():
    import random
    from datetime import timedelta

    from app.engine.ledger import replay

    r = random.Random(3)
    codes = ["600519", "000858", "601318", "000651"]
    start = date(2026, 1, 5)
    events = []
    for i in range(80):
        d = start + timedelta(days=i)
        for _ in range(r.randint(0, 3)):
            code = r.choice(codes)
            kind = r.choice(["BUY", "BUY", "SELL"])
            px = round(r.uniform(10, 20), 2)
            events.append({"trade_date": d, "kind": kind, "code": code, "name": code, "qty": 100, "price": px,
                           "amount": 100 * px, "fees": 5.0, "cash_delta": 0.0})
    close = lambda code, day: 15.0  # noqa: E731

    # the plain definition: holdings as of the day before each sell day
    rg = rl = pg = pl = 0
    for day in sorted({e["trade_date"] for e in events if e["kind"] == "SELL"}):
        before = replay(events, until=day - timedelta(days=1)).holdings
        sold = {e["code"]: e for e in events if e["trade_date"] == day and e["kind"] == "SELL"}
        for code, h in before.items():
            gain = (sold[code]["price"] if code in sold else close(code, day)) >= h.avg_cost
            if code in sold:
                rg, rl = rg + gain, rl + (not gain)
            else:
                pg, pl = pg + gain, pl + (not gain)
    de = leaks.disposition_effect(events, close)
    assert de["sample"] == {"realized_gains": rg, "realized_losses": rl, "paper_gains": pg, "paper_losses": pl}


def test_environment_sources_parse_the_real_shapes(monkeypatch):
    """Shapes as the sites answered on 2026-12-01 (values shortened)."""
    from datetime import date

    from app.market import sources

    pages = []

    def fake_get(url, params=None, **kw):
        if "csindex" in url:
            assert params["indexCode"] in ("000300", "000985")
            return _Resp({"code": "200", "data": [{"tradeDate": "20261127", "close": 4063.06, "peg": 13.27, "tradingValue": 9000.5},
                                                  {"tradeDate": "20261130", "close": 4114.32, "peg": 13.37, "tradingValue": 10874.34}]})
        if "datacenter" in url:
            pages.append(params["pageNumber"])
            if params["reportName"] == "RPTA_RZRQ_LSHJ":
                rows = [{"DIM_DATE": "2026-11-30 00:00:00", "RZYE": 2171516822306}] if params["pageNumber"] == 1 else [{"DIM_DATE": "2026-11-27 00:00:00", "RZYE": 2114251899756}]
                return _Resp({"result": {"pages": 2, "data": rows}})
            col = params["columns"].split(",")[1]
            return _Resp({"result": {"pages": 1, "data": [{"SOLAR_DATE": "2026-11-30 00:00:00", col: {"EMM00166466": 1.584, "EMG00001310": 4.93}[col]}]}})
        raise AssertionError(url)

    monkeypatch.setattr(sources.httpx, "get", fake_get)
    assert sources.ENV_SERIES["hs300_pe"](date(2026, 11, 20)) == {date(2026, 11, 27): 13.27, date(2026, 11, 30): 13.37}
    assert sources.ENV_SERIES["all_amount"](date(2026, 11, 20))[date(2026, 11, 30)] == 10874.34 * 1e8
    # 10-year columns, not the 30-year one (EMM00166469) that sits next to them
    assert sources.ENV_SERIES["bond_cn10"](date(2026, 11, 20)) == {date(2026, 11, 30): 1.584}
    assert sources.ENV_SERIES["bond_us10"](date(2026, 11, 20)) == {date(2026, 11, 30): 4.93}
    assert sources.ENV_SERIES["margin"](date(2026, 11, 20))[date(2026, 11, 27)] == 2114251899756 and pages[-2:] == [1, 2]


def test_past_turnover_adds_the_two_composites(monkeypatch):
    from datetime import date

    from app.market import sources

    bars = {"1.000001": ["2026-11-27,700000000000.0", "2026-11-30,800000000000.0"], "0.399106": ["2026-11-30,1000000000000.0"]}
    monkeypatch.setattr(sources.httpx, "get", lambda url, params=None, **kw: _Resp({"data": {"klines": bars[params["secid"]]}}))
    # a day missing from either composite is left out rather than half counted
    assert sources.em_turnover_history(date(2026, 11, 20), date(2026, 11, 30)) == {date(2026, 11, 30): 1.8e12}
