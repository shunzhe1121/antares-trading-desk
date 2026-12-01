import os
from datetime import date, timedelta

import pytest

os.environ["ANTARES_DISABLE_SCHEDULER"] = "1"
os.environ["ANTARES_MARKET_PROVIDER"] = "offline"


class FakeProvider:
    """Deterministic prices for tests."""

    name = "fake"

    def __init__(self, closes: dict[str, dict[date, float]], days: list[date]):
        self.closes = closes
        self.days = days

    def quotes(self, codes):
        return {}

    def daily_closes(self, code, start, end):
        return {d: p for d, p in self.closes.get(code, {}).items() if start <= d <= end}

    def trading_days(self, start, end):
        return [d for d in self.days if start <= d <= end]

    def code_by_name(self):
        return {"测试股份": "600001"}


def weekdays(end: date, n: int) -> list[date]:
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= timedelta(days=1)
    return sorted(out)


@pytest.fixture
def app_env(tmp_path, monkeypatch):
    monkeypatch.setenv("ANTARES_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ANTARES_INBOX_DIR", str(tmp_path / "inbox"))
    from app import config, db
    from app.market import provider

    config.get_settings.cache_clear()
    # the fake market's bars are all final, whatever the time of day the tests run
    from datetime import time

    from app import services

    monkeypatch.setattr(services, "BAR_FINAL_AT", time(0, 0))
    services._RECHECKED.clear()
    db.reset_engine(f"sqlite:///{tmp_path / 't.db'}")
    db.init_db()
    yield provider
    provider.set_provider(None)
