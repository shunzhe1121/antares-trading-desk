import time
from datetime import datetime, timedelta, timezone


def test_beijing_day_whatever_the_computer_clock(monkeypatch):
    from app.clock import now_cn, today_cn

    monkeypatch.setenv("TZ", "America/Los_Angeles")  # a desk run from abroad
    time.tzset()
    try:
        bj = datetime.now(timezone.utc) + timedelta(hours=8)
        assert abs((now_cn() - bj.replace(tzinfo=None)).total_seconds()) < 5
        assert today_cn() == bj.date()
    finally:
        monkeypatch.delenv("TZ")
        time.tzset()


def _next_utc(rt, after):
    from apscheduler.triggers.cron import CronTrigger

    nxt = CronTrigger(**rt.cron()).get_next_fire_time(None, after)
    return nxt.astimezone(timezone.utc).replace(tzinfo=None)


def test_each_market_reviewed_40_minutes_after_its_own_close():
    from app.clock import review_time

    after = datetime(2026, 7, 6, 0, 0, tzinfo=timezone.utc)  # a Monday in summer
    assert _next_utc(review_time("cn"), after) == datetime(2026, 7, 6, 7, 40)  # 15:40 Beijing
    assert _next_utc(review_time("hk"), after) == datetime(2026, 7, 6, 8, 50)  # 16:50 Hong Kong
    assert _next_utc(review_time("us"), after) == datetime(2026, 7, 6, 20, 40)  # 16:40 New York, daylight saving
    winter = datetime(2026, 12, 7, 0, 0, tzinfo=timezone.utc)
    assert _next_utc(review_time("us"), winter) == datetime(2026, 12, 7, 21, 40)  # 16:40 New York, standard time
    sat = datetime(2026, 7, 4, 0, 0, tzinfo=timezone.utc)
    assert _next_utc(review_time("cn"), sat) == datetime(2026, 7, 6, 7, 40)  # weekends skipped


def test_crypto_reviewed_at_nine_in_the_users_own_time_zone_every_day():
    from app.clock import review_time

    sat = datetime(2026, 7, 4, 0, 0, tzinfo=timezone.utc)
    assert _next_utc(review_time("crypto", "America/Los_Angeles"), sat) == datetime(2026, 7, 4, 16, 0)  # 09:00 PDT, a Saturday
    assert _next_utc(review_time("crypto", "Asia/Shanghai"), sat) == datetime(2026, 7, 4, 1, 0)  # 09:00 Beijing the same Saturday


def test_alert_times_read_in_beijing_time(app_env):
    from datetime import date

    from fastapi.testclient import TestClient

    from app import services
    from app.db import session_scope
    from app.models import AlertEvent

    with session_scope() as s:
        user = services.get_user(s)
        s.add(AlertEvent(user_id=user.id, fired_on=date(2026, 3, 2), fired_at=datetime(2026, 3, 2, 6, 12), message="x"))  # stored in UTC
    from app.main import app

    with TestClient(app) as c:
        assert c.get("/api/alerts").json()[0]["at"].startswith("2026-03-02T14:12")
