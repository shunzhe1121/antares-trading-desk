"""The desk runs on Beijing time, whatever the computer's own clock is set to: the A-share session, the
15:40 close review and "today" in every P&L figure all mean the Shanghai trading day."""
from datetime import date, datetime, timedelta, timezone

CN = timezone(timedelta(hours=8), "Asia/Shanghai")  # no daylight saving in China, so a fixed offset is exact


def now_cn() -> datetime:
    """Beijing wall-clock time, without tzinfo (the database stores naive times)."""
    return datetime.now(CN).replace(tzinfo=None)


def today_cn() -> date:
    return now_cn().date()


def cn(stored: datetime) -> datetime:
    """A time the database stored in UTC (models._utcnow), as Beijing wall-clock time for pages and for
    deciding which trading day it belongs to."""
    return stored.replace(tzinfo=timezone.utc).astimezone(CN).replace(tzinfo=None)
