from datetime import date, datetime, timedelta

from sqlalchemy import select

from app import services
from app.clock import CN
from app.models import PriceBar
from .conftest import FakeProvider

DAY = date(2026, 3, 4)  # a Wednesday
PREV = DAY - timedelta(days=1)


def at(monkeypatch, hh, mm):
    monkeypatch.setattr(services, "BAR_FINAL_AT", services.time(15, 30))
    monkeypatch.setattr(services, "now_cn", lambda: datetime(DAY.year, DAY.month, DAY.day, hh, mm, tzinfo=CN))
    services._RECHECKED.clear()


def test_todays_bar_is_not_stored_while_the_day_is_still_trading(app_env, monkeypatch):
    from app import db

    app_env.set_provider(FakeProvider({"600519": {PREV: 100.0, DAY: 103.0}}, [PREV, DAY]))
    at(monkeypatch, 10, 30)
    with db.session_scope() as s:
        have: dict = {}
        services._ensure_bars(s, "600519", PREV - timedelta(days=3), DAY, have)
        assert have == {PREV: 100.0}
    at(monkeypatch, 15, 45)
    with db.session_scope() as s:
        services._ensure_bars(s, "600519", PREV - timedelta(days=3), DAY, have)
        assert have == {PREV: 100.0, DAY: 103.0}


def test_recheck_corrects_a_close_saved_mid_session(app_env, monkeypatch):
    from app import db

    app_env.set_provider(FakeProvider({"600519": {PREV: 100.0, DAY: 103.0}}, [PREV, DAY]))
    with db.session_scope() as s:
        # an older version saved yesterday's bar during trading, and today's too
        s.add(PriceBar(code="600519", bar_date=PREV, close=98.7))
        s.add(PriceBar(code="600519", bar_date=DAY, close=101.2))
    at(monkeypatch, 10, 30)
    with db.session_scope() as s:
        assert services.recheck_recent_bars(s) == 2
        bars = {b.bar_date: b.close for b in s.scalars(select(PriceBar))}
        assert bars == {PREV: 100.0}  # corrected, and today's unfinished bar dropped
        assert services.recheck_recent_bars(s) == 0  # once per final day
