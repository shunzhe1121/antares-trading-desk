import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI

from .api.routes import router
from .db import init_db

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    from . import connections, services
    from .db import session_scope

    with session_scope() as s:
        user = services.get_user(s)
        services.repair_trades(s, user)  # older imports may predate today's rules
        services.merge_margin_warn(s, user)
        connections.adopt_env(s, user)  # push robots and the review model now live on the settings page
    _seed_demo()
    sched = None
    if os.environ.get("ANTARES_DISABLE_SCHEDULER") != "1":
        from .jobs import refresh_market_soon, refresh_prices_soon, scan_inbox, start_scheduler

        scan_inbox()
        sched = start_scheduler()
        refresh_prices_soon()  # fill the price cache without holding up startup
        refresh_market_soon()  # today's mood, plus the past few weeks the sites still have
    yield
    if sched:
        sched.shutdown(wait=False)


def _seed_demo() -> None:
    """Demo mode only: fill an empty database with the invented trader (market/demo.py)."""
    from . import services
    from .db import session_scope
    from .market.demo import DemoProvider, seed, seed_after_prices
    from .market.provider import get_provider

    provider = get_provider()
    if not isinstance(provider, DemoProvider):
        return
    with session_scope() as s:
        user = services.get_user(s)
        if not seed(s, user, provider):
            from sqlalchemy import select

            from .market.provider import OfflineProvider, set_provider
            from .models import Trade

            if s.scalar(select(Trade.id).where(Trade.user_id == user.id, Trade.source != "demo").limit(1)):
                # Never price someone's real records with invented quotes.
                logging.getLogger(__name__).warning("demo mode on a database with real trades: using cached prices only")
                set_provider(OfflineProvider())
            return
    from .jobs import refresh_prices

    refresh_prices()  # instant here: the demo market needs no downloads
    with session_scope() as s:
        services.snapshot_market(s)  # mood and sector history for the market page
        seed_after_prices(s, services.get_user(s), provider)


app = FastAPI(title="Antares Trading Desk", lifespan=lifespan)
app.include_router(router)
