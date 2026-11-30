"""What time it is for each market the desk follows, whatever the computer's own clock is set to.

A-shares are the only market with data today, so "now" and "today" without a market mean Beijing time. Each
market's close review goes out 40 minutes after that market closes, on its own exchange clock (New York has
daylight saving, so zones come from zoneinfo, not fixed offsets); crypto never closes and is reviewed at 09:00
in the user's own time zone."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

UTC = timezone.utc


@dataclass(frozen=True)
class Market:
    tz: ZoneInfo
    close: time | None  # None: trades around the clock, every day


MARKETS = {
    "cn": Market(ZoneInfo("Asia/Shanghai"), time(15, 0)),
    "hk": Market(ZoneInfo("Asia/Hong_Kong"), time(16, 10)),  # the closing auction ends at 16:10
    "us": Market(ZoneInfo("America/New_York"), time(16, 0)),
    "crypto": Market(ZoneInfo("UTC"), None),  # its day turns at 00:00 UTC (08:00 Beijing): today_in("crypto")
}
REVIEW_AFTER_CLOSE = timedelta(minutes=40)
CRYPTO_REVIEW_AT = time(9, 0)  # in the user's own time zone

CN = MARKETS["cn"].tz


def now_in(market: str = "cn") -> datetime:
    """The market's wall-clock time, without tzinfo (the database stores naive times)."""
    return datetime.now(MARKETS[market].tz).replace(tzinfo=None)


def today_in(market: str = "cn") -> date:
    return now_in(market).date()


def now_cn() -> datetime:
    return now_in("cn")


def today_cn() -> date:
    return today_in("cn")


def cn(stored: datetime) -> datetime:
    """A time the database stored in UTC (models._utcnow), as Beijing wall-clock time for pages and for
    deciding which trading day it belongs to."""
    return stored.replace(tzinfo=UTC).astimezone(CN).replace(tzinfo=None)


@dataclass(frozen=True)
class ReviewTime:
    """When a market's close review is sent: a wall-clock time in a zone, on weekdays only or every day."""

    tz: ZoneInfo
    at: time
    weekdays_only: bool

    def cron(self) -> dict:
        """Arguments for an APScheduler cron trigger."""
        out = {"hour": self.at.hour, "minute": self.at.minute, "timezone": self.tz}
        if self.weekdays_only:
            out["day_of_week"] = "mon-fri"
        return out


def review_time(market: str, user_tz: str | None = None) -> ReviewTime:
    m = MARKETS[market]
    if m.close is None:
        return ReviewTime(ZoneInfo(user_tz or "Asia/Shanghai"), CRYPTO_REVIEW_AT, weekdays_only=False)
    at = (datetime.combine(date(2000, 1, 3), m.close) + REVIEW_AFTER_CLOSE).time()
    return ReviewTime(m.tz, at, weekdays_only=True)
