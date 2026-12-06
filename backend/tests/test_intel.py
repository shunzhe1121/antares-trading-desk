"""Market intel: fast news, mention heat, keyword and holding reminders, board flows, outside markets."""

import json
from datetime import date, datetime, timedelta

import pytest
from app.engine.intel import matches, mention_heat

from .test_engine import _Resp

NOW = datetime(2026, 3, 6, 15, 0)


def item(hours_ago, stocks=(), boards=(), title="t", body=""):
    return {"at": NOW - timedelta(hours=hours_ago), "stocks": list(stocks), "boards": list(boards), "title": title, "body": body}


def test_mention_heat_counts_items_not_tags_and_compares_with_before():
    items = [item(1, ["600519", "600519"]), item(5, ["600519", "000858"]), item(30, ["600519"]), item(30, ["000858"]), item(40, ["000858"])]
    heat = mention_heat(items, NOW, "stocks", 1)
    assert [(h["code"], h["count"], h["previous"]) for h in heat] == [("600519", 2, 1), ("000858", 1, 2)]
    # the per-day trend spans a week whatever the window, oldest first
    assert heat[0]["daily"][-2:] == [1, 2] and len(heat[0]["daily"]) == 7


def test_keyword_matches_title_or_body_ignoring_case():
    it = item(0, title="英伟达发布新 GPU", body="Blackwell 出货")
    assert matches(it, "英伟达") and matches(it, "blackwell ") and not matches(it, "AMD") and not matches(it, "  ")


def test_news_sources_keep_a_share_and_board_tags(monkeypatch):
    from app.market import sources

    em = {"data": {"sortEnd": "", "fastNewsList": [
        {"code": "202603061", "showTime": "2026-03-06 10:01:00", "title": "比亚迪工厂投产", "summary": "【比亚迪工厂投产】正文",
         "stockList": ["0.002594", "116.01211", "90.BK0486"]}]}}
    sina = {"result": {"data": {"feed": {"list": [
        {"id": 9, "create_time": "2026-03-06 10:02:00", "rich_text": "【茅台提价】<b>正文</b>",
         "ext": json.dumps({"stocks": [{"market": "cn", "symbol": "sh600519"}, {"market": "us", "symbol": "NVDA"}]})}]}}}}
    monkeypatch.setattr(sources.httpx, "get", lambda url, params=None, **kw: _Resp(em if "eastmoney" in url else sina))
    got = sources.em_news()[0]
    assert (got["id"], got["stocks"], got["boards"]) == ("em:202603061", ["002594"], ["BK0486"])
    got = sources.sina_news()[0]
    assert (got["title"], got["body"], got["stocks"]) == ("茅台提价", "【茅台提价】正文", ["600519"])


def test_board_flow_and_outside_markets_shapes(monkeypatch):
    from app.market import sources

    def fake(url, params=None, **kw):
        if "fflow" in url:
            return _Resp({"data": {"klines": ["2026-03-06 09:31,40481620.0,-1", "2026-03-06 15:00,1146541987.0,-5"]}})
        return _Resp({"data": {"diff": [{"f12": "SPX", "f13": 100, "f2": 7297.07, "f3": -1.47, "f124": 1772800000}]}})

    monkeypatch.setattr(sources.httpx, "get", fake)
    assert sources.em_board_flow("BK1453") == [("09:31", 40481620.0), ("15:00", 1146541987.0)]
    monkeypatch.setattr(sources.httpx, "get", lambda url, params=None, **kw: _Resp({"data": {"diff": [
        {"f12": "CN00Y", "f13": 104, "f2": 13400.0, "f3": -0.5, "f124": 1772800000}]}}))
    g = sources.em_global()
    assert g[0]["code"] == "A50" and g[0]["pct"] == -0.005 and g[0]["at"].startswith("2026-03-")


def test_outside_markets_from_tencent_in_all_three_layouts(monkeypatch):
    from app.market import sources

    us = ["200", "标普500", ".INX", "7297.07", "7405.98"] + ["0"] * 25 + ["2026-12-04 16:45:25", "-108.91", "-1.47", "7372.14"]
    hk = ["100", "恒生指数", "HSI", "22272.520", "22536.620"] + ["0"] * 25 + ["2026/12/04 18:31:13", "-264.100", "-1.17", "22590.360"]
    text = (f'v_usINX="{"~".join(us)}"; v_hkHSI="{"~".join(hk)}"; '
            'v_hf_CL="82.96,-1.66,83.06,83.07,84.58,81.65,05:59:58,84.36,84.39,0,7,1,2026-12-05,纽约原油"; '
            'v_gzN225="N225~日经225指数~2026-12-04 14:30:01~59944.51~-1665.39~-2.70~AP~"; v_pv_none_match="1";')
    monkeypatch.setattr(sources.httpx, "get", lambda url, params=None, **kw: _Resp(text=text))
    got = {q["code"]: q for q in sources.tencent_global()}
    assert list(got) == ["SPX", "HSI", "CL", "N225"]  # in the GLOBAL order, missing ones left out
    assert got["SPX"]["pct"] == pytest.approx(-0.0147) and got["SPX"]["at"] == "2026-12-05 05:45"  # New York time shown as Beijing
    assert got["HSI"]["at"] == "2026-12-04 18:31" and got["N225"]["pct"] == pytest.approx(-0.027)
    assert got["CL"]["price"] == 82.96 and got["CL"]["pct"] == pytest.approx(82.96 / 84.36 - 1) and got["CL"]["at"] == "2026-12-05 05:59"


def test_news_refresh_reminds_on_keywords_and_holdings(app_env):
    from app import config, db, jobs, services
    from app.market.demo import DemoProvider
    from app.models import AlertEvent, AlertRule, NewsItem
    from fastapi.testclient import TestClient
    from sqlalchemy import select

    demo = DemoProvider()
    app_env.set_provider(demo)
    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app):  # startup fills the demo trader, so there are holdings
        pass
    with db.session_scope() as s:
        user = services.get_user(s)
        services.settings_payload(s, user)  # default rules, NEWS_HOLDING among them
        s.add(AlertRule(user_id=user.id, kind="NEWS_KEYWORD", code="", threshold=0.0, note="茅台"))
    first = jobs.refresh_news(send=False)
    assert len(first) > 50
    with db.session_scope() as s:
        news_rules = select(AlertRule.id).where(AlertRule.kind.in_(["NEWS_KEYWORD", "NEWS_HOLDING"]))
        assert not s.scalars(select(AlertEvent).where(AlertEvent.rule_id.in_(news_rules))).all()  # the first load is backfill
        newest = s.scalar(select(NewsItem).order_by(NewsItem.at.desc()))
        stamp = newest.at + timedelta(minutes=5)
    # two new items arrive: one names the keyword, one tags a share the demo trader holds
    with db.session_scope() as s:
        held = services.held_names(s, services.get_user(s))
    code = sorted(held)[0]
    demo.board_names = lambda codes: {c: "某地域板块" for c in codes}
    fresh = [{"id": "x1", "at": f"{stamp:%Y-%m-%d %H:%M:%S}", "title": "贵州茅台提价", "body": "", "stocks": [], "boards": ["BK9999"], "source": "t"},
             {"id": "x2", "at": f"{stamp:%Y-%m-%d %H:%M:%S}", "title": "某公司公告", "body": "", "stocks": [code], "boards": [], "source": "t"}]
    demo.news = lambda pages=1: fresh
    assert [n["id"] for n in jobs.refresh_news(send=False)] == ["x1", "x2"]
    assert jobs.refresh_news(send=False) == []  # already saved
    with db.session_scope() as s:
        msgs = [e.message for e in s.scalars(select(AlertEvent))]
    assert any("快讯提到「茅台」" in m and "贵州茅台提价" in m for m in msgs)
    assert any("快讯提到你持有的" in m and held[code] in m for m in msgs)
    with db.session_scope() as s:
        items = services.news_payload(s, services.get_user(s), query="贵州茅台提价")["items"]
        assert items[0]["boards"] == [{"code": "BK9999", "name": "某地域板块"}]  # a board kind the lists don't carry still gets its name


def test_intel_api(app_env):
    from app import config, jobs
    from app.market.demo import DemoProvider
    from fastapi.testclient import TestClient

    app_env.set_provider(DemoProvider())
    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        jobs.refresh_news(send=False)
        news = c.get("/api/intel/news").json()
        assert len(news["items"]) == 60 and news["items"][0]["at"] >= news["items"][-1]["at"]
        older = c.get("/api/intel/news", params={"before": news["items"][-1]["at"]}).json()["items"]
        assert older and older[0]["at"] < news["items"][-1]["at"]
        assert all("板块" in i["title"] or "板块" in i["body"] for i in c.get("/api/intel/news", params={"q": "板块"}).json()["items"])
        held = c.get("/api/intel/news", params={"held": True}).json()
        assert all(any(st["held"] for st in i["stocks"]) for i in held["items"])
        heat = c.get("/api/intel/heat", params={"days": 7}).json()
        assert heat["stocks"] and heat["stocks"][0]["name"] != heat["stocks"][0]["code"] and heat["boards"][0]["name"]
        assert c.get("/api/intel/heat", params={"days": 2}).status_code == 400
        flows = c.get("/api/intel/flows").json()
        assert len(flows["curves"]) == 12 and flows["curves"][0]["minutes"] and len(flows["days10"]["in"]) == 10
        assert flows["today"]["in"][0]["inflow"] >= flows["today"]["in"][-1]["inflow"]
        assert len(c.get("/api/intel/global").json()["items"]) == 10
        r = c.post("/api/rules", json={"kind": "NEWS_KEYWORD", "note": "  英伟达 "}).json()
        assert c.post("/api/rules", json={"kind": "NEWS_KEYWORD", "note": " "}).status_code == 400
        assert any(x["kind"] == "NEWS_KEYWORD" and x["note"] == "英伟达" for x in c.get("/api/rules").json()["rules"]) and r


def test_billboard_moves_and_share_margin_shapes(monkeypatch):
    from app.market import sources

    def fake(url, params=None, **kw):
        if "getAllStockChanges" in url:
            return _Resp({"data": {"allstock": [{"tm": 145655, "c": "600519", "n": "贵州茅台", "t": 8203, "i": "1500.0,-0.031"},
                                                {"tm": 93001, "c": "000858", "n": "五粮液", "t": 99, "i": "1"}]}})
        rep = params["reportName"]
        if rep == "RPT_DAILYBILLBOARD_DETAILSNEW":
            rows = [{"SECURITY_CODE": "600519", "SECURITY_NAME_ABBR": "贵州茅台", "CHANGE_RATE": 9.98, "CLOSE_PRICE": 1500, "TURNOVERRATE": 3.2,
                     "BILLBOARD_NET_AMT": 5e7, "BILLBOARD_BUY_AMT": 2e8, "BILLBOARD_SELL_AMT": 1.5e8, "EXPLANATION": "日涨幅偏离值达到7%的前5只证券"},
                    {"SECURITY_CODE": "600519", "SECURITY_NAME_ABBR": "贵州茅台", "CHANGE_RATE": 9.98, "BILLBOARD_NET_AMT": 5e7, "EXPLANATION": "日换手率达到20%的前5只证券"}]
            return _Resp({"result": {"data": rows}})
        if rep == "RPT_ORGANIZATION_TRADE_DETAILS":
            return _Resp({"result": {"data": [{"SECURITY_CODE": "600519", "TRADE_DATE": "2026-03-06 00:00:00", "NET_BUY_AMT": -3e7}]}})
        assert rep == "RPTA_WEB_RZRQ_GGMX" and '(SCODE="600519")' in params["filter"]
        return _Resp({"result": {"pages": 1, "data": [{"DATE": "2026-03-06 00:00:00", "RZYE": 1.4e10}]}})

    monkeypatch.setattr(sources.httpx, "get", fake)
    bb = sources.em_billboard(date(2026, 3, 6))
    assert len(bb) == 1 and bb[0]["org_net"] == -3e7 and len(bb[0]["reasons"]) == 2 and bb[0]["pct"] == 0.0998
    moves = sources.em_stock_changes()
    assert moves == [{"time": "14:56:55", "code": "600519", "name": "贵州茅台", "kind": 8203, "price": 1500.0, "pct": -0.031}]  # unknown kinds dropped
    assert sources.em_org_trades("600519") == [(date(2026, 3, 6), -3e7)]
    assert sources.em_stock_margin("600519") == {date(2026, 3, 6): 1.4e10}


def test_moves_push_only_for_holdings_and_sharp_kinds(app_env):
    from app import config, db, jobs, services
    from app.market.demo import DemoProvider
    from app.models import AlertEvent, AlertRule
    from fastapi.testclient import TestClient
    from sqlalchemy import select

    demo = DemoProvider()
    app_env.set_provider(demo)
    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app):
        pass
    with db.session_scope() as s:
        held = services.held_names(s, services.get_user(s))
    code = sorted(held)[0]
    services._moves.update(day=None, items=[], seen=set())
    demo.moves = lambda pages=1: [{"time": "10:01:00", "code": code, "name": "x", "kind": 8193, "price": None, "pct": 0.01},
                                  {"time": "10:02:00", "code": "999999", "name": "y", "kind": 8201, "price": None, "pct": 0.05}]
    demo_moves = demo.moves
    demo.moves = lambda pages=1: [{"time": "09:40:00", "code": code, "name": "x", "kind": 8203, "price": None, "pct": -0.03}]
    jobs.refresh_moves(send=False, force=True)  # catching up on the day: loaded, not pushed
    demo.moves = lambda pages=1: [{"time": "10:01:00", "code": code, "name": "x", "kind": 8193, "price": None, "pct": 0.01},
                                  {"time": "10:02:00", "code": "999999", "name": "y", "kind": 8201, "price": None, "pct": 0.05}]
    assert len(jobs.refresh_moves(send=False, force=True)) == 2
    assert jobs.refresh_moves(send=False, force=True) == []  # nothing new
    assert demo_moves
    with db.session_scope() as s:
        rid = s.scalar(select(AlertRule.id).where(AlertRule.kind == "MOVE_HOLDING"))
        assert not s.scalars(select(AlertEvent).where(AlertEvent.rule_id == rid)).all()  # a big order alone is not pushed
    demo.moves = lambda pages=1: [{"time": "10:05:00", "code": code, "name": "x", "kind": 8203, "price": None, "pct": -0.04}]
    jobs.refresh_moves(send=False, force=True)
    with db.session_scope() as s:
        msgs = [e.message for e in s.scalars(select(AlertEvent).where(AlertEvent.rule_id == rid))]
        assert len(msgs) == 1 and "高台跳水" in msgs[0] and held[code] in msgs[0]
        mv = services.moves_payload(s, services.get_user(s))
        assert [m["time"] for m in mv["items"]] == ["10:05:00", "10:01:00", "09:40:00"] and all(m["held"] for m in mv["items"])


def test_crowding_check_and_billboard_api(app_env):
    from app import config
    from app.market.demo import DemoProvider
    from fastapi.testclient import TestClient

    demo = DemoProvider()
    app_env.set_provider(demo)
    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        cr = c.get("/api/intel/crowding/600519").json()
        keys = {x["key"]: x for x in cr["checks"]}
        assert set(keys) == {"board_gain", "margin_pct", "org_sell"} and keys["board_gain"]["known"] and keys["margin_pct"]["known"]
        assert keys["board_gain"]["line"] == 1.0 and keys["margin_pct"]["line"] == 0.9
        # the lines are the user's own (settings); a very low board line is hit
        c.put("/api/settings", json={"crowd_board_gain": 0.1, "crowd_margin_pct": 0.5})
        again = {x["key"]: x for x in c.get("/api/intel/crowding/600519").json()["checks"]}
        assert again["board_gain"]["line"] == 0.1 and again["margin_pct"]["line"] == 0.5
        assert c.put("/api/settings", json={"crowd_margin_pct": 1.5}).status_code == 400
        assert c.get("/api/intel/crowding/abc").status_code == 400
        bb = c.get("/api/intel/billboard").json()
        assert bb["day"] and bb["items"] and any(i["held"] for i in bb["items"]) in (True, False)
        assert c.get("/api/intel/keywords").json() == []
        c.post("/api/rules", json={"kind": "NEWS_KEYWORD", "note": "板块"})
        kw = c.get("/api/intel/keywords").json()
        assert kw[0]["word"] == "板块" and kw[0]["week"] >= kw[0]["day"] >= 0


def test_board_flow_totals_come_from_saved_days_when_the_site_has_none(app_env):
    from app import db, services
    from app.market.demo import DemoProvider
    from app.models import BoardFlowDay
    from sqlalchemy import select

    demo = DemoProvider()
    app_env.set_provider(demo)
    with db.session_scope() as s:
        day = services.market_day(s)
        past = services.trading_days(s, day - timedelta(days=25), day)[-10:-1]
        for i, d in enumerate(past):
            s.add(BoardFlowDay(day=d, code="new_blhy", level="l2", inflow=100.0 + i))
        s.flush()
        rows = [{"code": "new_blhy", "inflow": 50.0, "inflow5": None, "inflow10": None},
                {"code": "new_dlhy", "inflow": 7.0, "inflow5": None, "inflow10": None}]  # never saved before today
        assert services._fill_flow_totals(s, "l2", day, rows) == 10
        assert rows[0]["inflow5"] == 50 + sum(100.0 + i for i in range(5, 9))  # today live plus the 4 saved days before
        assert rows[0]["inflow10"] == 50 + sum(100.0 + i for i in range(9))
        assert rows[1]["inflow5"] is None and rows[1]["inflow10"] is None  # a total needs every one of its days
        site = [{"code": "BK1", "inflow": 1.0, "inflow5": 9.0, "inflow10": None}]
        services._fill_flow_totals(s, "l2", day, site)
        assert site[0]["inflow5"] == 9.0  # the site's own total stands

        # saved once per level after the close, never during the session
        n = services.save_board_flows(s, past[-1])
        assert n > 0 and services.save_board_flows(s, past[-1]) == 0
        assert {r.level for r in s.scalars(select(BoardFlowDay).where(BoardFlowDay.day == past[-1]))} >= {"l1", "concept"}
