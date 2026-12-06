import json
from datetime import datetime, time

from fastapi.testclient import TestClient

from app.clock import today_cn

from .conftest import FakeProvider, weekdays


def test_end_to_end_import_dashboard_rules_and_signals(app_env, monkeypatch):
    days = weekdays(today_cn(), 30)
    closes = {"000858": {d: 100 + i for i, d in enumerate(days)}, "510300": {d: 4.0 for d in days}}
    app_env.set_provider(FakeProvider(closes, days))
    monkeypatch.setenv("ANTARES_SIGNAL_API_KEY", "k")
    from app import config

    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        snap = {
            "as_of": days[-1].isoformat(),
            "account": {"total_asset": 20000, "total_liability": 5000, "available_funds": 0},
            "trades": [{"accountType": "2", "stockCode": "000858", "stockName": "五粮液", "entryPrice": str(100 + 20),
                        "entryCount": "100", "entryMoney": str(100 * 120), "entryDate": days[20].isoformat(), "opName": "买入", "feeTotal": "5"}],
        }
        r = c.post("/api/import", files={"file": ("snap.json", json.dumps(snap).encode(), "application/json")})
        assert r.status_code == 200 and r.json()["added"] == 1
        # importing the same snapshot again adds nothing
        assert c.post("/api/import", files={"file": ("snap.json", json.dumps(snap).encode(), "application/json")}).json()["added"] == 0

        d = c.get("/api/dashboard").json()
        assert d["position_count"] == 1
        assert d["total_mv"] == 100 * (100 + len(days) - 1)
        assert d["margin"]["liability"] == 5000

        pos = c.get("/api/positions").json()["positions"][0]
        assert pos["code"] == "000858" and pos["qty"] == 100

        rules = c.get("/api/rules").json()["rules"]
        assert any(x["kind"] == "LEVERAGE_MAX" for x in rules)
        assert c.post("/api/rules", json={"kind": "PRICE_BELOW", "code": "000858", "threshold": 90}).status_code == 200

        assert c.post("/api/plans", json={"code": "000858", "buy_price": 120, "stop_price": 130}).status_code == 400

        assert c.post("/api/signals", json={"strategy": "t", "code": "000858", "side": "buy"}, headers={"x-api-key": "bad"}).status_code == 401
        assert c.post("/api/signals", json={"strategy": "t", "code": "000858", "side": "buy"}, headers={"x-api-key": "k"}).status_code == 200

        eq = c.get("/api/equity").json()["series"]
        bought = [r for r in eq if r["buy"]]
        assert len(bought) == 1 and bought[0]["day"] == days[20].isoformat() and bought[0]["buy"] == 12000 and bought[0]["sell"] == 0
        assert "trade_stats" in c.get("/api/leaks").json()
        assert c.get("/api/versus?period=month").status_code == 200
        assert c.get("/api/versus?period=all").json()["period"] == "all"

        ms = c.get("/api/market/status").json()
        assert ms["held"] == 1 and ms["with_history"] == 1 and ms["missing"] == [] and "refresh" in ms
        assert c.post("/api/prices/refresh").json()["started"]

        st = c.get("/api/settings").json()
        assert st["daily_loss_pct"] == 0.02 and st["margin_warn"] == 1.5 and st["margin_call"] == 1.3
        st = c.put("/api/settings", json={"daily_loss_pct": 0.03, "margin_warn": 1.4}).json()
        assert st["daily_loss_pct"] == 0.03 and st["margin_warn"] == 1.4 and st["margin_call"] == 1.3
        assert c.put("/api/settings", json={"margin_call": 9}).status_code == 400
        assert st["color_convention"] == "cn"
        assert c.put("/api/settings", json={"color_convention": "intl"}).json()["color_convention"] == "intl"
        assert c.put("/api/settings", json={"color_convention": "rainbow"}).status_code == 400
        rules = {r["kind"]: r for r in c.get("/api/rules").json()["rules"]}
        assert rules["DAILY_DRAWDOWN_MAX"]["threshold"] == 0.03
        # the margin warning line and the maintenance-ratio push rule are one number, editable from either side
        assert rules["MAINT_RATIO_MIN"]["threshold"] == 1.4
        r = rules["MAINT_RATIO_MIN"]
        c.patch(f"/api/rules/{r['id']}", json={"kind": r["kind"], "threshold": 1.8})
        assert c.get("/api/settings").json()["margin_warn"] == 1.8

        focus = c.get("/api/stock/000858?days=60").json()
        assert focus["name"] == "五粮液" and focus["qty"] == 100
        assert len(focus["closes"]) == len(days)
        assert focus["fills"] == [{"date": days[20].isoformat(), "side": "buy", "price": 120.0, "qty": 100.0}]


def test_archive_lists_every_round_and_what_happened_after_selling(app_env):
    days = weekdays(today_cn(), 40)
    closes = {"000858": {d: 100 + i for i, d in enumerate(days)}, "510300": {d: 4.0 for d in days}}
    app_env.set_provider(FakeProvider(closes, days))
    from app import config

    config.get_settings.cache_clear()
    from app.main import app

    def trade(day, op, qty, price):
        return {"accountType": "1", "stockCode": "000858", "stockName": "五粮液", "entryPrice": str(price), "entryCount": str(qty),
                "entryMoney": str(qty * price), "entryDate": day.isoformat(), "opName": op, "feeTotal": "0"}

    with TestClient(app) as c:
        snap = {"as_of": days[-1].isoformat(), "account": {"total_asset": 30000, "total_liability": 0},
                "trades": [trade(days[5], "买入", 100, 105), trade(days[15], "卖出", 100, 115), trade(days[30], "买入", 100, 130)]}
        assert c.post("/api/import", files={"file": ("s.json", json.dumps(snap).encode(), "application/json")}).json()["added"] == 3

        a = c.get("/api/archive").json()
        assert a["summary"]["rounds"] == 1 and a["summary"]["win_rate"] == 1.0 and a["summary"]["realized"] == 1000
        open_round, closed_round = a["rounds"]  # newest first
        assert open_round["closed"] is None and open_round["pnl"] == 100 * (100 + 39 - 130)
        assert closed_round["hold_days"] == (days[15] - days[5]).days and closed_round["buys"] == 1 and closed_round["sells"] == 1
        # closes run 100+i, so ten days after selling at 115 the price is 125 + 10 = higher
        assert closed_round["after_sell"]["days"] == 10 and closed_round["after_sell"]["max"] == round((115 + 10) / 115 - 1, 4)
        (stock,) = a["stocks"]
        assert stock["rounds"] == 2 and stock["wins"] == 1 and stock["holding"] is True

        d = c.get("/api/archive/000858").json()
        assert len(d["fills"]) == 3 and not d["history_pending"] and d["closes"][0]["date"] == days[0].isoformat()
        assert [x["avg_cost"] for x in d["cost_steps"]] == [105.0, None, 130.0]
        assert [r["closed"] for r in d["rounds"]] == [days[15].isoformat(), None]


class FakeMarket(FakeProvider):
    """A market-wide feed on top of the price fake: the limit pools keep only the last few days."""

    def __init__(self, closes, days):
        super().__init__(closes, days)
        self.kept = set(days[-4:])
        self.board_calls = 0

    def indices(self):
        return {"indices": [{"code": "000001", "name": "上证指数", "price": 3600.0, "pct": 0.012}], "breadth": {"up": 3000, "down": 2000, "flat": 100}, "turnover": 1.5e12, "day": self.days[-1].isoformat(), "source": "fake"}

    def distribution(self):
        return {11: 60, 5: 400, 0: 30, -3: 800, -11: 5}

    def limit_pool(self, kind, day):
        if day not in self.kept:
            return []
        n = {"zt": 3, "dt": 1, "zb": 1}[kind]
        return [{"code": f"{kind}{i}", "name": f"{kind}{i}", "streak": i + 1 if kind == "zt" else 0, "industry": "电池"} for i in range(n)]

    def boards(self, level, top=None, ascending=False):
        if level == "l2":
            return [{"code": "BK1", "name": "保险Ⅱ", "pct": 0.03}, {"code": "BK2", "name": "白酒Ⅱ", "pct": -0.01}, {"code": "BK3", "name": "电池", "pct": 0.05}]
        if level == "l1":
            return [{"code": "BKA", "name": "有色金属", "pct": 0.02}, {"code": "BKB", "name": "食品饮料", "pct": -0.01}]
        return [{"code": "BKC", "name": "锂矿概念", "pct": 0.04}][:top]

    def board_history(self, code, days):
        self.board_calls += 1
        return [(d, 0.01 if code == "BKA" else -0.005) for d in self.days[-days:]]

    def industries(self, codes):
        return {c: "保险Ⅱ" for c in codes}

    def turnover_history(self, start, end):
        self.turnover_calls = getattr(self, "turnover_calls", 0) + 1
        return {d: 1.2e12 for d in self.days if start <= d <= end}


def test_market_mood_boards_and_rotation(app_env, monkeypatch):
    from app import services as _services

    monkeypatch.setattr(_services, "now_cn", lambda: datetime.combine(today_cn(), time(20, 0)))  # after the close
    days = weekdays(today_cn(), 30)
    closes = {"601318": {d: 40.0 for d in days}, "510300": {d: 4.0 for d in days}}
    fake = FakeMarket(closes, days)
    app_env.set_provider(fake)
    from app import config, db, services

    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        trade = {"accountType": "1", "stockCode": "601318", "stockName": "中国平安", "entryPrice": "40", "entryCount": "100",
                 "entryMoney": "4000", "entryDate": days[-3].isoformat(), "opName": "买入", "feeTotal": "0"}
        snap = {"as_of": days[-1].isoformat(), "account": {"total_asset": 4000, "total_liability": 0}, "trades": [trade]}
        assert c.post("/api/import", files={"file": ("s.json", json.dumps(snap).encode(), "application/json")}).json()["added"] == 1

        with db.session_scope() as s:
            first = services.snapshot_market(s)
        assert first["mood"] and first["boards"] == 2
        assert first["backfill_days"] == 3  # the site kept 4 days; today is one of them
        assert first["backfill_boards"] == 2 and fake.board_calls == 2
        with db.session_scope() as s:
            again = services.snapshot_market(s)
        assert again["backfill_days"] == 0 and fake.board_calls == 2  # history is fetched once
        assert first["backfill_turnover"] >= 15 and fake.turnover_calls == 1 and "backfill_turnover" not in again

        m = c.get("/api/market/mood").json()
        assert m["breadth"]["up"] == 3000 and m["limits"]["zt"] == 3 and m["limits"]["max_streak"] == 3
        assert m["distribution"][-1]["count"] == 60 and m["day"] == days[-1].isoformat()

        b = c.get("/api/market/boards").json()
        h = b["holdings"][0]
        assert h["code"] == "601318" and h["industry"] == "保险Ⅱ" and h["board"] == {"code": "BK1", "pct": 0.03, "rank": 2, "of": 3}

        hist = c.get("/api/market/history").json()
        assert [d["zt"] for d in hist["mood"]][-4:] == [3, 3, 3, 3] and hist["mood"][-1]["up"] == 3000
        assert hist["mood"][-2]["up"] is None  # breadth only exists for days seen live
        assert hist["mood"][-2]["turnover"] == 1.2e12 and hist["mood"][-1]["turnover"] == 1.5e12  # turnover is backfilled; today stays live
        assert hist["rotation"]["boards"][0]["name"] == "有色金属" and len(hist["rotation"]["days"]) == 10


def test_close_review_uses_the_model_only_when_it_stays_out_of_advice(app_env, monkeypatch):
    days = weekdays(today_cn(), 30)
    closes = {"000858": {d: 100.0 for d in days}, "510300": {d: 4.0 for d in days}}
    app_env.set_provider(FakeProvider(closes, days))
    from app import config
    from app.ai import llm

    config.get_settings.cache_clear()
    from app.main import app

    def trade(day, op, qty, price):
        return {"accountType": "1", "stockCode": "000858", "stockName": "五粮液", "entryPrice": str(price), "entryCount": str(qty),
                "entryMoney": str(qty * price), "entryDate": day.isoformat(), "opName": op, "feeTotal": "0"}

    day = days[-1]
    with TestClient(app) as c:
        snap = {"as_of": day.isoformat(), "account": {"total_asset": 30000, "total_liability": 0},
                "trades": [trade(days[-3], "买入", 100, 105), trade(day, "买入", 100, 95)]}
        c.post("/api/import", files={"file": ("s.json", json.dumps(snap).encode(), "application/json")})

        # no model configured: the rule-based review, nothing sent anywhere
        sent = []
        monkeypatch.setattr(llm, "complete", lambda cfg, system, user, **kw: sent.append(user) or "x")
        r = c.post(f"/api/reviews/{day}").json()
        assert r["source"] == "rules" and not sent and "补仓（比成本低 10%）" in r["text"] and "没有计划卡" in r["text"]
        assert r["facts"]["fills"][0]["tags"][0].startswith("补仓")

        conn = c.put("/api/connections", json={"llm_provider": "openai", "llm_base_url": "https://api.deepseek.com", "llm_model": "m1", "llm_api_key": "sk-secret-1234"}).json()
        assert conn["llm"]["ready"] and conn["llm"]["key_hint"] == "…1234" and "sk-secret" not in json.dumps(conn)
        assert c.get("/api/reviews").json()["ai"]["model"] == "m1"
        monkeypatch.setattr(llm, "complete", lambda cfg, system, user, **kw: sent.append(user) or "### 今天\n你补仓了五粮液。")
        r = c.post(f"/api/reviews/{day}").json()
        assert r["source"] == "ai" and r["model"] == "m1" and "补仓" in r["text"]
        assert "不给任何买入" in review_prompt() and '"tags"' in sent[-1]

        monkeypatch.setattr(llm, "complete", lambda cfg, system, user, **kw: "### 今天\n建议你明天逢高减仓，目标价 120。")
        r = c.post(f"/api/reviews/{day}").json()
        assert r["source"] == "rules" and "目标价" in r["note"]

        def boom(cfg, system, user, **kw):
            raise llm.LLMError("连不上模型服务：ConnectError")

        monkeypatch.setattr(llm, "complete", boom)
        r = c.post(f"/api/reviews/{day}").json()
        assert r["source"] == "rules" and "连不上" in r["note"]

        listing = c.get("/api/reviews").json()
        assert listing["items"] == [{"day": day.isoformat(), "source": "rules"}]
        assert c.get(f"/api/reviews/{day}").json()["day"] == day.isoformat()
        assert c.get(f"/api/reviews/{days[0]}").status_code == 404


def review_prompt() -> str:
    from app.engine.review import SYSTEM_PROMPT

    return SYSTEM_PROMPT


def test_guard_rules_can_be_moved_and_restored(app_env):
    app_env.set_provider(FakeProvider({}, weekdays(today_cn(), 5)))
    from app import config

    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        rules = c.get("/api/rules").json()["rules"]
        share = next(r for r in rules if r["kind"] == "POSITION_SHARE_MAX")
        c.patch(f"/api/rules/{share['id']}", json={"kind": "POSITION_SHARE_MAX", "enabled": False})
        assert c.patch(f"/api/rules/{share['id']}", json={"kind": "POSITION_SHARE_MAX", "threshold": 0.3}).status_code == 200
        after = next(r for r in c.get("/api/rules").json()["rules"] if r["id"] == share["id"])
        assert after["threshold"] == 0.3 and after["enabled"] is False  # only what was sent changes

        c.delete(f"/api/rules/{share['id']}")
        assert c.post("/api/rules", json={"kind": "POSITION_SHARE_MAX"}).status_code == 200
        back = next(r for r in c.get("/api/rules").json()["rules"] if r["kind"] == "POSITION_SHARE_MAX")
        assert back["threshold"] == 0.40
        assert c.post("/api/rules", json={"kind": "PRICE_BELOW", "code": "600000"}).status_code == 400


def test_repos_booked_as_sells_are_repaired_and_new_ones_classified(app_env):
    days = weekdays(today_cn(), 10)
    app_env.set_provider(FakeProvider({"600000": {d: 10.0 for d in days}}, days))
    from app import config, db, services
    from app.importers.common import NormalizedRow
    from app.models import Trade

    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app):
        with db.session_scope() as s:
            user = services.get_user(s)
            # an older import stored both repo legs as stock sales
            for d, cash in ((days[-3], -154001.54), (days[-2], 154003.90)):
                s.add(Trade(user_id=user.id, trade_date=d, trade_time="", kind="SELL", code="131810", name="Ｒ-001", qty=1540, price=0.925,
                            amount=154000.0, fees=0.0, cash_delta=cash, source="t", dedup_key=f"{d:%Y%m%d}|SELL|131810|1540|0.925", note="证券卖出"))
        with db.session_scope() as s:
            assert services.repair_trades(s, services.get_user(s)) == 2
        with db.session_scope() as s:
            user = services.get_user(s)
            kinds = sorted({t.kind for t in s.query(Trade).all()})
            assert kinds == ["REPO"]
            # the same rows arriving again from a new export are recognised, and a new repo is classified
            row = lambda d, cash: NormalizedRow(trade_date=d, kind="SELL", code="131810", name="Ｒ-001", qty=1540, price=0.925, amount=154000.0, cash_delta=cash)
            res = services.import_rows(s, user, [row(days[-3], -154001.54), row(days[-1], -154001.54)])
            assert res["added"] == 1
            assert s.query(Trade).filter(Trade.kind == "SELL").count() == 0
            ctx = services.build_context(s, user, lookback_days=20, live=False)
            assert max(abs(r["pnl"] or 0) for r in ctx["pnl"]) < 5  # only fees and interest


def test_old_margin_warn_setting_merges_into_the_push_rule(app_env):
    from sqlalchemy import select

    from app import services
    from app.db import session_scope
    from app.models import AlertRule, UserSetting

    def setup(threshold: float, note: str, warn: str | None):
        with session_scope() as s:
            user = services.get_user(s)
            services.settings_payload(s, user)  # creates the default rules
            for row in s.scalars(select(UserSetting).where(UserSetting.user_id == user.id)):
                s.delete(row)
            rule = s.scalar(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.kind == "MAINT_RATIO_MIN"))
            rule.threshold, rule.note = threshold, note
            if warn:
                s.add(UserSetting(user_id=user.id, key="margin_warn", value=warn))

    def merged() -> float:
        with session_scope() as s:
            user = services.get_user(s)
            services.merge_margin_warn(s, user)
            assert not s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == "margin_warn"))
            return services.settings_payload(s, user)["margin_warn"]

    old_note = "维持担保比例不低于 200%"
    setup(2.0, old_note, "1.45")
    assert merged() == 1.45  # untouched rule takes the setting
    setup(1.8, "", "1.5")
    assert merged() == 1.8  # a rule the user moved keeps its value
    setup(2.0, old_note, None)
    assert merged() == 1.5  # neither touched: the new default
    with session_scope() as s:
        rule = s.scalar(select(AlertRule).where(AlertRule.kind == "MAINT_RATIO_MIN"))
        rule.threshold, rule.note = 2.0, old_note  # chosen after the merge: left alone from now on
    assert merged() == 2.0


def test_push_robots_and_model_are_set_on_the_page_and_kept_sealed(app_env, monkeypatch):
    from sqlalchemy import select

    from app import config, connections
    from app.alerts import notifier
    from app.db import session_scope
    from app.models import UserSetting

    monkeypatch.setenv("ANTARES_WECOM_WEBHOOK", "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=old-env-key")
    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        # the old setting from the deployment's environment was moved onto the page at startup
        conn = c.get("/api/connections").json()
        assert conn["wecom"] == {"set": True, "hint": "…-key"} and conn["feishu"]["set"] is False
        assert c.put("/api/connections", json={"feishu": "https://example.com/hook"}).status_code == 400
        assert c.put("/api/connections", json={"llm_provider": "gemini"}).status_code == 400
        conn = c.put("/api/connections", json={"feishu": "https://open.feishu.cn/open-apis/bot/v2/hook/abc-9876"}).json()
        assert conn["feishu"]["hint"] == "…9876" and conn["wecom"]["set"]  # fields left out stay

        sent = []
        monkeypatch.setattr(notifier, "push_each", lambda conn, title, body: sent.append((conn.wecom, conn.feishu)) or {"wecom": True, "feishu": True})
        from app.api import routes
        monkeypatch.setattr(routes, "push_each", notifier.push_each)
        assert c.post("/api/push/test").status_code == 200 and sent[-1][1].endswith("abc-9876")
        assert c.post("/api/connections/llm/test").status_code == 400  # nothing to test yet

        assert c.put("/api/connections", json={"wecom": "", "feishu": ""}).json()["wecom"]["set"] is False
        assert c.post("/api/push/test").status_code == 400

    with session_scope() as s:
        user = s.scalars(select(UserSetting)).first().user_id
        stored = {r.key: r.value for r in s.scalars(select(UserSetting).where(UserSetting.user_id == user))}
        assert "migrated_env_connections" in stored and not any("old-env-key" in v for v in stored.values())
    with session_scope() as s:
        from app import services

        u = services.get_user(s)
        connections.update(s, u, {"llm_api_key": "sk-top-secret"})
        raw = s.scalar(select(UserSetting.value).where(UserSetting.key == "conn.llm_api_key"))
        assert "sk-top-secret" not in raw and connections.load(s, u).llm.api_key == "sk-top-secret"
    config.get_settings.cache_clear()


def test_everything_a_user_sets_up_is_reachable_from_the_page(app_env, monkeypatch):
    """Signal key, push switches, codes for name-only trades, clearing the records: no file edits needed."""
    days = weekdays(today_cn(), 20)
    closes = {"000858": {d: 100.0 for d in days}, "510300": {d: 4.0 for d in days}}
    app_env.set_provider(FakeProvider(closes, days))
    from app import config, jobs

    config.get_settings.cache_clear()
    from app.main import app

    with TestClient(app) as c:
        sig = {"strategy": "t", "code": "000858", "side": "buy"}
        assert c.post("/api/signals", json=sig, headers={"x-api-key": ""}).status_code == 401
        key = c.post("/api/connections/signal-key").json()["key"]
        conn = c.get("/api/connections").json()
        assert conn["signal"] == {"set": True, "hint": "…" + key[-4:]} and key not in json.dumps(conn)
        assert c.post("/api/signals", json=sig, headers={"x-api-key": key}).status_code == 200
        newer = c.post("/api/connections/signal-key").json()["key"]
        assert c.post("/api/signals", json=sig, headers={"x-api-key": key}).status_code == 401  # the old key stops
        assert c.post("/api/signals", json=sig, headers={"x-api-key": newer}).status_code == 200
        c.delete("/api/connections/signal-key")
        assert c.post("/api/signals", json=sig, headers={"x-api-key": newer}).status_code == 401

        # scheduled pushes can be switched off; the switch is read where the job pushes
        assert c.get("/api/connections").json()["push"] == {"close_review": True, "weekly": True}
        c.put("/api/connections", json={"wecom": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x", "push_weekly": False})
        pushed = []
        monkeypatch.setattr(jobs, "push", lambda conn, title, body: pushed.append(title) or True)
        jobs.weekly_report(send=True)
        assert pushed == [] and c.get("/api/connections").json()["push"]["weekly"] is False
        c.put("/api/connections", json={"push_weekly": True})
        jobs.weekly_report(send=True)
        assert pushed == ["[Antares] 周报"]

        # the margin interest rate is set on the page and used for the daily interest
        assert c.put("/api/settings", json={"margin_rate": 0.25}).status_code == 400
        assert c.put("/api/settings", json={"margin_rate": 0.065}).json()["margin_rate"] == 0.065

        # the user's own risk rules: single-trade risk, drawdown tiers, caps; the single-stock cap is the push rule
        got = c.put("/api/settings", json={"risk_per_trade": 0.008, "dd_cool": 0.12, "dd_stop": 0.25, "cool_days": 15, "cap_single": 0.2,
                                           "cap_single_weak": 0.12, "cap_total_weak": 0.6}).json()
        assert (got["risk_per_trade"], got["dd_cool"], got["cool_days"], got["cap_single"]) == (0.008, 0.12, 15, 0.2)
        assert any(r["kind"] == "POSITION_SHARE_MAX" and r["threshold"] == 0.2 for r in c.get("/api/rules").json()["rules"])
        assert c.put("/api/settings", json={"dd_stop": 0.1}).status_code == 400  # must sit beyond the cooling line
        assert c.put("/api/settings", json={"risk_per_trade": 0.2}).status_code == 400
        got = c.put("/api/settings", json={"crowd_board_gain": 0.8, "crowd_margin_pct": 0.85}).json()
        assert (got["crowd_board_gain"], got["crowd_margin_pct"]) == (0.8, 0.85)
        r = c.get("/api/risk").json()
        assert r["state"] in ("normal", "cooling", "reduce_only") and r["risk_pct"] == 0.008 and r["single_cap"] == 0.2
        size = c.get("/api/risk/size", params={"buy": 10, "stop": 9}).json()
        assert size["shares"] % 100 == 0 and size["budget"] == round(r["net"] * 0.008 * r["risk_mult"], 2)

        # a margin export without a code column: the user types the code on the page
        snap = {"as_of": days[-1].isoformat(), "account": {"total_asset": 30000, "total_liability": 0},
                "trades": [{"accountType": "1", "stockCode": "", "stockName": "某某ETF", "entryPrice": "1.5", "entryCount": "1000",
                            "entryMoney": "1500", "entryDate": days[-2].isoformat(), "opName": "买入", "feeTotal": "0"}]}
        c.post("/api/import", files={"file": ("s.json", json.dumps(snap).encode(), "application/json")})
        missing = c.get("/api/codes/missing").json()
        assert missing == [{"name": "某某ETF", "trades": 1, "candidates": []}]
        assert c.post("/api/codes", json={"name": "某某ETF", "code": "51ab"}).status_code == 400
        assert c.post("/api/codes", json={"name": "某某ETF", "code": "512880"}).json() == {"fixed": 1}
        assert c.get("/api/codes/missing").json() == []
        assert any(p["code"] == "512880" for p in c.get("/api/positions").json()["positions"])

        # clearing the records keeps rules and settings
        assert c.post("/api/data/clear", json={"confirm": "好"}).status_code == 400
        out = c.post("/api/data/clear", json={"confirm": "清空"}).json()
        assert out["trades"] == 1 and c.get("/api/positions").json()["positions"] == []
        assert c.get("/api/rules").json()["rules"] and c.get("/api/connections").json()["wecom"]["set"]


def test_price_lines_show_the_price_of_shares_not_held(app_env):
    from app.main import app

    class Quoted(FakeProvider):
        def quotes(self, codes):
            return {c: {"price": 41.5, "prev_close": 40.0, "pct": 0.0375, "name": "招商银行"} for c in codes if c == "600036"}

    app_env.set_provider(Quoted({}, weekdays(today_cn(), 5)))
    with TestClient(app) as c:
        c.post("/api/rules", json={"kind": "PRICE_BELOW", "code": "600036", "threshold": 40})
        line = next(r for r in c.get("/api/rules").json()["rules"] if r["code"] == "600036")
        assert line["price"] == 41.5 and line["name"] == "招商银行"


def test_broker_margin_figures_anchor_the_debt_and_survive_a_sync(app_env):
    days = weekdays(today_cn(), 10)
    app_env.set_provider(FakeProvider({"000858": {d: 100.0 for d in days}, "510300": {d: 4.0 for d in days}}, days))
    from app.main import app

    with TestClient(app) as c:
        trade = {"accountType": "2", "stockCode": "000858", "stockName": "五粮液", "entryPrice": "100", "entryCount": "1000",
                 "entryMoney": "100000", "entryDate": days[-3].isoformat(), "opName": "买入", "feeTotal": "0"}
        snap = {"as_of": days[-1].isoformat(), "account": {"total_asset": 90000, "total_liability": 10000}, "trades": [trade]}
        c.post("/api/import", files={"file": ("snap.json", json.dumps(snap).encode(), "application/json")})
        # holdings 100k; the broker says debt 40k at a 260% ratio, so 4k of cash is left
        m = c.post("/api/margin/snapshot", json={"liability": 40000, "maintenance_ratio": 2.6}).json()
        assert m["liability"] == 40000 and m["maintenance_ratio"] == 2.6 and m["cash"] == 4000 and m["source"] == "manual"
        # a ledger snapshot the same day does not overwrite what was typed in
        c.post("/api/import", files={"file": ("snap.json", json.dumps(snap).encode(), "application/json")})
        assert c.get("/api/positions").json()["margin"]["liability"] == 40000
        assert c.post("/api/margin/snapshot", json={"liability": 40000, "maintenance_ratio": 0.9}).status_code == 400


def test_mood_history_keeps_only_closed_days_and_repairs_bad_ones(app_env, monkeypatch):
    """A day is saved once it has closed and the site's figures are about it; saved days that were cut short
    (mid-session) or copied from a stale answer are re-checked against the daily bars."""
    from app import db, services
    from app.models import MarketDay

    days = weekdays(today_cn(), 30)
    fake = FakeMarket({"601318": {d: 40.0 for d in days}}, days)
    app_env.set_provider(fake)
    last = days[-1]

    def at(hh, mm):
        return lambda: datetime.combine(last, time(hh, mm))

    with db.session_scope() as s:
        services.trading_days(s, days[0], last)  # calendar in place
        s.add(MarketDay(day=days[-3], turnover=9e11, up=1000, zt=3, dt=1, zb=1, max_streak=3))  # saved mid-session
        s.add(MarketDay(day=days[-2], turnover=9e11, up=1200, zt=3, dt=1, zb=1, max_streak=3))  # a stale copy of it

    monkeypatch.setattr(services, "now_cn", at(10, 30))
    services._repaired_on = None
    with db.session_scope() as s:
        first = services.snapshot_market(s)
        assert not first["mood"] and s.get(MarketDay, last) is None  # still trading: nothing saved for today
        a, b = s.get(MarketDay, days[-3]), s.get(MarketDay, days[-2])
        assert a.turnover == b.turnover == 1.2e12 and a.up is None and b.up is None  # up counts went with the bad turnover
        assert first["repaired"] == 2

    monkeypatch.setattr(services, "now_cn", at(15, 30))
    live = fake.indices
    stale = {**live(), "day": days[-2].isoformat()}  # the site still answers with the last session
    monkeypatch.setattr(fake, "indices", lambda: stale)
    with db.session_scope() as s:
        services.snapshot_market(s)
        row = s.get(MarketDay, last)
        assert row.zt == 3 and row.up is None and row.turnover is None  # limit pools are dated; index figures were not today's

    monkeypatch.setattr(fake, "indices", live)
    with db.session_scope() as s:
        services.snapshot_market(s)
        row = s.get(MarketDay, last)
        assert row.up == 3000 and row.turnover == 1.5e12
