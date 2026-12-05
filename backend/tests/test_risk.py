from datetime import date, timedelta

from app.engine.leaks import deposits_after_drawdown
from app.engine.risk import drawdown_tiers, position_size, today_tier, unit_nav

D0 = date(2026, 3, 2)


def days(n):
    return [D0 + timedelta(days=i) for i in range(n)]


def nav_of(values):
    return list(zip(days(len(values)), values))


def test_unit_nav_ignores_money_moved_in():
    # 100k → loses 10k → 50k paid in → flat: net assets fall then rise, the unit NAV only falls
    rows = [
        {"day": D0, "pnl": 0.0, "transfer": 0.0},
        {"day": D0 + timedelta(1), "pnl": -10_000.0, "transfer": 0.0},
        {"day": D0 + timedelta(2), "pnl": 0.0, "transfer": 50_000.0},
    ]
    nav = unit_nav(rows, 140_000)
    assert [round(u, 4) for _, u in nav] == [1.0, 0.9, 0.9]


def test_cooling_starts_on_the_crossing_day_and_runs_its_days():
    tiers = drawdown_tiers(nav_of([1.0, 0.95, 0.89, 0.9, 0.9, 0.9]), 0.10, 0.20, 3)
    assert [t["state"] for t in tiers] == ["normal", "normal", "cooling", "cooling", "cooling", "normal"]
    assert tiers[2]["days_left"] == 3 and tiers[4]["days_left"] == 1


def test_reduce_only_until_back_within_the_cooling_line():
    tiers = drawdown_tiers(nav_of([1.0, 0.79, 0.85, 0.91]), 0.10, 0.20, 1)
    assert [t["state"] for t in tiers] == ["normal", "reduce_only", "reduce_only", "normal"]


def test_today_tier_halves_risk_outside_normal():
    t = today_tier(drawdown_tiers(nav_of([1.0, 0.85]), 0.10, 0.20, 20))
    assert t["state"] == "cooling" and t["risk_mult"] == 0.5 and t["drawdown"] == -0.15 and t["days_left"] == 20
    assert today_tier([])["state"] == "normal"


def test_position_size_by_risk_lots_and_cap():
    # 1% of 300k = 3000 at risk; 1.00 a share → 3000 shares
    r = position_size(300_000, 0.01, 1.0, 10.0, 9.0)
    assert (r["shares"], r["cost"], r["capped"]) == (3000, 30_000, False)
    # cooling: half the risk, rounded down to lots
    assert position_size(300_000, 0.01, 0.5, 10.0, 9.0)["shares"] == 1500
    # a tight stop would buy 30k shares; the 20% single-stock cap allows 6000
    r = position_size(300_000, 0.01, 1.0, 10.0, 9.9, 0.20)
    assert (r["shares"], r["capped"], r["share_of_net"]) == (6000, True, 0.2)
    # a stop above the price is no plan
    assert position_size(300_000, 0.01, 1.0, 10.0, 10.5)["shares"] == 0


def test_deposits_flagged_only_inside_a_tier():
    tiers = drawdown_tiers(nav_of([1.0, 0.85, 0.85, 1.0]), 0.10, 0.20, 1)
    rows = [{"day": d, "transfer": 1000.0} for d in days(4)]
    got = deposits_after_drawdown(rows, tiers)["items"]
    # day 2's deposit comes after the day-1 close in cooling; day 3's after a normal close
    assert [x["day"] for x in got] == [(D0 + timedelta(2)).isoformat()]


def test_limit_down_by_board():
    from app.engine.limits import at_limit_down, limit_down

    assert limit_down("600519", "贵州茅台", 1465.50) == 1318.95
    assert limit_down("300750", "宁德时代", 218.80) == 175.04
    assert limit_down("688981", "中芯国际", 100.0) == 80.0
    assert limit_down("000001", "*ST某某", 10.0) == 9.5
    assert limit_down("510300", "沪深300ETF", 4.123) == 3.711
    assert at_limit_down("600519", "贵州茅台", 1318.95, 1465.50) and not at_limit_down("600519", "贵州茅台", 1319.0, 1465.50)


def test_stop_alert_says_when_it_cannot_be_acted_on():
    from app.alerts.rules import _cannot_sell

    assert "跌停" in _cannot_sell("600519", {"name": "贵州茅台", "price": 1318.95, "prev_close": 1465.5, "volume": 100})
    assert "停牌" in _cannot_sell("600519", {"name": "贵州茅台", "price": 1465.5, "prev_close": 1465.5, "volume": 0})
    assert _cannot_sell("600519", {"name": "贵州茅台", "price": 1400.0, "prev_close": 1465.5, "volume": None}) == ""


def test_new_default_rules_reach_existing_users_once(app_env):
    from sqlalchemy import select

    from app import db, services
    from app.alerts.rules import ensure_default_rules
    from app.models import AlertRule

    with db.session_scope() as s:
        user = services.get_user(s)
        # an account from before the cooling-off rule, which had deleted the leverage line
        s.add(AlertRule(user_id=user.id, kind="MAINT_RATIO_MIN", code="", threshold=1.5, note=""))
        s.flush()
        kinds = lambda: sorted(s.scalars(select(AlertRule.kind).where(AlertRule.user_id == user.id)))  # noqa: E731
        ensure_default_rules(s, user)
        assert kinds() == ["DRAWDOWN_TIER", "MAINT_RATIO_MIN", "MOVE_HOLDING", "NEWS_HOLDING"]  # the new ones arrive; the deleted one stays gone
        s.delete(s.scalar(select(AlertRule).where(AlertRule.kind == "DRAWDOWN_TIER")))
        s.flush()
        ensure_default_rules(s, user)
        assert kinds() == ["MAINT_RATIO_MIN", "MOVE_HOLDING", "NEWS_HOLDING"]  # and once deleted, it is not offered again


def test_cooling_off_reminds_once_on_entering_and_can_be_switched_off(app_env):
    from datetime import date

    from sqlalchemy import select

    from app import db, services
    from app.alerts.rules import evaluate
    from app.models import AlertRule

    pos = {"margin": {"net_asset": 100_000.0}, "positions": []}
    risk = {"state": "cooling", "prev_state": "normal", "drawdown": -0.11, "days_left": 20}
    with db.session_scope() as s:
        user = services.get_user(s)
        services.settings_payload(s, user)  # creates the default rules
        msgs = evaluate(s, user, pos, 0.0, {}, date(2026, 3, 4), send=False, risk=risk)
        assert any("冷静期" in m for m in msgs)
        # still cooling the next day: no new reminder
        assert not evaluate(s, user, pos, 0.0, {}, date(2026, 3, 5), send=False, risk={**risk, "prev_state": "cooling"})
        s.scalar(select(AlertRule).where(AlertRule.kind == "DRAWDOWN_TIER")).enabled = False
        s.flush()
        assert not evaluate(s, user, pos, 0.0, {}, date(2026, 3, 6), send=False, risk=risk)
        assert services.risk_payload(s, user)["enabled"] is False and services.risk_payload(s, user)["risk_mult"] == 1.0


def _walk(n, start, step):
    return {D0 + timedelta(days=i): start + step * i for i in range(n)}


def test_environment_reads_rule_four():
    from app.engine.env import environment, stock_bond_spread, temperature

    cfg = {"cap_single": 0.2, "cap_single_weak": 0.15, "cap_total_weak": 0.5}
    rising = {"cyb": _walk(200, 2000, 5), "hs300": _walk(200, 3800, 2), "margin": _walk(200, 1.8e12, 1e9),
              "hs300_pe": _walk(200, 12, 0.001), "bond_cn10": {D0: 2.0}, "bond_us10": {D0: 4.5},
              "all_amount": _walk(200, 1e12, 0), "float_mv": {D0: 8e13}, "margin_share": _walk(200, 2.0, 0.001), "all_pe": _walk(200, 15, 0.01)}
    env = environment(rising, [], cfg)
    assert env["tier"] == "strong" and not env["weak"] and env["caps"] == {"single": 0.2, "total": None}
    # context readings: China − US 10-year gap, turnover / float value (in percent), percentiles
    assert env["rate_gap"]["now"] == -2.5 and env["turnover_rate"]["now"] == 1.25
    assert env["valuation"]["percentile"] == 1.0 and env["crowding"]["percentile"] == 1.0
    # ChiNext falls under its 60-day average: rule 4 is hit
    falling = {**rising, "cyb": _walk(200, 3000, -5)}
    env = environment(falling, [], cfg)
    assert env["weak"] and env["caps"] == {"single": 0.15, "total": 0.5}
    assert [c["key"] for c in env["conditions"] if c["hit"]] == ["cyb_below_ma60"]
    # the yield carries over days it is not published; spread = earnings yield − yield
    assert round(stock_bond_spread({D0 + timedelta(1): 10.0}, {D0: 2.0})[D0 + timedelta(1)], 4) == 8.0
    assert temperature({"up": 3000, "down": 1000, "zt": 80, "dt": 20, "zb": 20, "max_streak": 7}) == 83.8
    assert temperature({}) is None


def test_environment_card_from_saved_series(app_env):
    from app import db, services
    from app.market.demo import DemoProvider

    app_env.set_provider(DemoProvider())
    with db.session_scope() as s:
        user = services.get_user(s)
        from app.models import EnvDay
        from sqlalchemy import select

        s.add(EnvDay(key="cn10y", day=D0, value=2.07))  # an old key that held the 30-year yield
        assert services.refresh_env(s, force=True)["cyb"] > 200
        assert not s.scalars(select(EnvDay).where(EnvDay.key == "cn10y")).all()
        env = services.market_env_payload(s, user)
        assert env["tier"] in ("weak", "neutral", "strong") and env["spread"]["percentile"] is not None
        assert len(env["cyb"]["ma_series"]) > 100 and env["margin"]["change20"] is not None
        assert all(env[k]["now"] is not None for k in ("valuation", "crowding", "rate_gap", "turnover_rate"))
        r = services.risk_payload(s, user, env)
        assert r["single_cap"] == env["caps"]["single"]
