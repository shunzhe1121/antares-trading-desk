from fastapi.testclient import TestClient


def test_demo_mode_fills_every_page_without_network(app_env, monkeypatch):
    monkeypatch.setenv("ANTARES_MARKET_PROVIDER", "demo")
    from app import config

    config.get_settings.cache_clear()
    app_env.set_provider(None)
    from app.main import app

    with TestClient(app) as c:
        d = c.get("/api/dashboard").json()
        assert d["position_count"] >= 3 and d["margin"]["liability"] > 0 and not d["pnl_missing"]
        assert len(c.get("/api/equity").json()["series"]) > 200
        leaks = c.get("/api/leaks").json()
        assert leaks
        assert c.get("/api/archive").json()
        mood = c.get("/api/market/mood").json()
        assert mood["indices"] and mood["distribution"] and mood["limits"]["zt"] > 0
        boards = c.get("/api/market/boards").json()
        assert boards["l1"] and all(h["board"] for h in boards["holdings"])
        assert c.get("/api/market/history").json()["rotation"]["boards"]
        assert c.get("/api/reviews").json()
        assert c.get("/api/plans").json()
        # restarting does not seed twice
    with TestClient(app) as c:
        assert c.get("/api/dashboard").json()["position_count"] == d["position_count"]


def test_demo_mode_never_prices_real_records(app_env, monkeypatch):
    from datetime import date

    from app import config, services
    from app.db import session_scope
    from app.importers.common import NormalizedRow

    monkeypatch.setenv("ANTARES_MARKET_PROVIDER", "demo")
    config.get_settings.cache_clear()
    app_env.set_provider(None)
    with session_scope() as s:
        services.import_rows(s, services.get_user(s), [NormalizedRow(trade_date=date(2026, 3, 2), kind="BUY", code="600000", name="浦发银行",
                                                                       qty=100, price=10, amount=1000, cash_delta=-1005, source="broker")])
    from app.main import app

    with TestClient(app) as c:
        assert c.get("/api/health").json()["demo"] is False
        assert c.get("/api/dashboard").json()["position_count"] == 1
