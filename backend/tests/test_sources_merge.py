"""One trades table fed by two kinds of source: broker exports (every fill) and 同花顺投资账本 (one row per order
at its average price). The same day's trading must count once whichever arrives first."""
from datetime import date

D = date(2026, 3, 2)


def _fill(qty, price, kind="SELL", source="broker:x", code="600519", name="贵州茅台"):
    from app.importers.common import NormalizedRow

    amount = qty * price
    return NormalizedRow(trade_date=D, kind=kind, code=code, name=name, qty=qty, price=price, amount=amount, fees=5,
                         cash_delta=amount - 5 if kind == "SELL" else -amount - 5, source=source)


def _stored(s, user):
    from sqlalchemy import select

    from app.models import Trade

    return sorted((t.source, t.qty, t.price) for t in s.scalars(select(Trade).where(Trade.user_id == user.id)))


EXPORT = [_fill(200, 1500.0), _fill(300, 1502.0)]  # the broker's two fills
ORDER = [_fill(500, 1501.2, source="mcp:tzzb")]  # the ledger's one order at the average


def test_ledger_after_export_adds_nothing(app_env):
    from app import services
    from app.db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        services.import_rows(s, user, list(EXPORT))
        assert services.import_rows(s, user, list(ORDER))["added"] == 0
        assert [q for _, q, _ in _stored(s, user)] == [200, 300]


def test_export_after_ledger_takes_over(app_env):
    from app import services
    from app.db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        services.import_rows(s, user, list(ORDER))
        assert services.import_rows(s, user, list(EXPORT))["added"] == 1  # two fills in, one order out
        assert {src for src, _, _ in _stored(s, user)} == {"broker:x"}


def test_an_order_still_filling_at_midday_is_replaced_at_the_close(app_env):
    from app import services
    from app.db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        services.import_rows(s, user, [_fill(200, 1500.0, source="mcp:tzzb")])
        services.import_rows(s, user, list(ORDER))
        assert _stored(s, user) == [("mcp:tzzb", 500, 1501.2)]


def test_other_stocks_and_sides_are_left_alone(app_env):
    from app import services
    from app.db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        services.import_rows(s, user, list(EXPORT))
        services.import_rows(s, user, [_fill(100, 48.0, kind="BUY", source="mcp:tzzb", code="601318", name="中国平安")])
        assert len(_stored(s, user)) == 3


def test_duplicates_already_stored_are_cleaned_up(app_env):
    from sqlalchemy import select

    from app import services
    from app.db import session_scope
    from app.models import Trade

    with session_scope() as s:
        user = services.get_user(s)
        for r in EXPORT + ORDER:  # how an older version stored both
            s.add(Trade(user_id=user.id, trade_date=r.trade_date, kind=r.kind, code=r.code, name=r.name, qty=r.qty, price=r.price,
                        amount=r.amount, fees=r.fees, cash_delta=r.cash_delta, source=r.source, dedup_key=r.identity()))
        s.flush()
        assert services.repair_trades(s, user) == 1
        assert len(s.scalars(select(Trade)).all()) == 2


def test_a_ledger_sync_replaces_its_own_earlier_rows_whatever_their_shape(app_env):
    """On the day itself the ledger lists each fill; once settled, one row per order. The same 400 shares must
    not end up counted as both."""
    from app import services
    from app.db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        same_day = [_fill(100, 1500.0, source="mcp:tzzb") for _ in range(3)] + [_fill(100, 1504.0, source="mcp:tzzb")]
        services.import_rows(s, user, same_day, window=(D, D))
        settled = [_fill(400, 1501.0, source="mcp:tzzb")]
        services.import_rows(s, user, settled, window=(D, D))
        assert _stored(s, user) == [("mcp:tzzb", 400, 1501.0)]
