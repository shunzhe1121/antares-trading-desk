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


def test_scheduled_pushes_are_on_beijing_time():
    from apscheduler.triggers.cron import CronTrigger

    from app.clock import CN

    nxt = CronTrigger(day_of_week="mon-fri", hour=15, minute=40, timezone=CN).get_next_fire_time(None, datetime(2026, 11, 30, 1, 0, tzinfo=CN))
    assert nxt.astimezone(timezone.utc).hour == 7 and nxt.astimezone(timezone.utc).minute == 40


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
