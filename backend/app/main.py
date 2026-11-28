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


app = FastAPI(title="Antares Trading Desk", lifespan=lifespan)
app.include_router(router)
