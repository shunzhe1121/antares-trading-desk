"""ORM models. Every user-owned row carries user_id so the schema is multi-tenant ready."""
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def _utcnow() -> datetime:
    from datetime import timezone

    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)


class Account(Base):
    """A broker account. kind: 'cash' (普通) or 'margin' (两融)."""

    __tablename__ = "accounts"
    __table_args__ = (UniqueConstraint("user_id", "label"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    label: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(16), default="cash")
    market: Mapped[str] = mapped_column(String(16), default="CN_A")


class Trade(Base):
    """A normalized ledger event.

    kind: BUY / SELL (security trades), DEPOSIT / WITHDRAW (bank transfers),
    DIVIDEND / TAX / INTEREST / FEE (cash events), MARGIN_REPAY,
    SHARE_IN / SHARE_OUT (security moved between own accounts).
    amount is always the absolute gross trade value; cash_delta is the signed cash effect.
    """

    __tablename__ = "trades"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    account_id: Mapped[int | None] = mapped_column(ForeignKey("accounts.id"), nullable=True)
    trade_date: Mapped[date] = mapped_column(Date, index=True)
    trade_time: Mapped[str] = mapped_column(String(8), default="")
    kind: Mapped[str] = mapped_column(String(16), index=True)
    code: Mapped[str] = mapped_column(String(16), default="", index=True)
    name: Mapped[str] = mapped_column(String(64), default="")
    qty: Mapped[float] = mapped_column(Float, default=0.0)
    price: Mapped[float] = mapped_column(Float, default=0.0)
    amount: Mapped[float] = mapped_column(Float, default=0.0)
    fees: Mapped[float] = mapped_column(Float, default=0.0)
    cash_delta: Mapped[float] = mapped_column(Float, default=0.0)
    source: Mapped[str] = mapped_column(String(32), default="")
    dedup_key: Mapped[str] = mapped_column(String(160), index=True)
    note: Mapped[str] = mapped_column(Text, default="")


class AccountSnapshot(Base):
    """Point-in-time account totals (from the investment-ledger bridge or manual input)."""

    __tablename__ = "account_snapshots"
    __table_args__ = (UniqueConstraint("user_id", "as_of"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    as_of: Mapped[date] = mapped_column(Date)
    total_asset: Mapped[float] = mapped_column(Float, default=0.0)
    total_liability: Mapped[float] = mapped_column(Float, default=0.0)
    cash: Mapped[float] = mapped_column(Float, default=0.0)
    source: Mapped[str] = mapped_column(String(32), default="")


class PriceBar(Base):
    __tablename__ = "price_bars"
    __table_args__ = (UniqueConstraint("code", "bar_date"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(16), index=True)
    bar_date: Mapped[date] = mapped_column(Date, index=True)
    close: Mapped[float] = mapped_column(Float)


class MarketDay(Base):
    """Market-wide mood for one trading day (shared market data, not user data). Breadth and turnover
    exist only for days the app saw live; limit counts can be filled in for the past few weeks."""

    __tablename__ = "market_days"
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    up: Mapped[int | None] = mapped_column(Integer, nullable=True)
    down: Mapped[int | None] = mapped_column(Integer, nullable=True)
    flat: Mapped[int | None] = mapped_column(Integer, nullable=True)
    turnover: Mapped[float | None] = mapped_column(Float, nullable=True)
    zt: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dt: Mapped[int | None] = mapped_column(Integer, nullable=True)
    zb: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_streak: Mapped[int | None] = mapped_column(Integer, nullable=True)


class NewsItem(Base):
    """One fast-news item (shared market data). `stocks` / `boards` are the codes the site tagged, comma-joined."""

    __tablename__ = "news_items"
    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, index=True)  # Beijing time, as the site shows it
    title: Mapped[str] = mapped_column(String(256))
    body: Mapped[str] = mapped_column(Text, default="")
    stocks: Mapped[str] = mapped_column(String(256), default="")
    boards: Mapped[str] = mapped_column(String(256), default="")
    source: Mapped[str] = mapped_column(String(16), default="")


class EnvDay(Base):
    """One day of a market-environment series (shared market data): see market/sources.ENV_SERIES for keys."""

    __tablename__ = "env_days"
    __table_args__ = (UniqueConstraint("key", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(16), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    value: Mapped[float] = mapped_column(Float)


class BoardFlowDay(Base):
    """One board's net inflow on one trading day, saved after the close (shared market data). It sums the 5 /
    10-day totals when the site that answered has none (Sina, or Eastmoney's delayed host). Codes keep the
    sites apart: Eastmoney's BKxxxx count large orders only, Sina's new_xxx count all orders."""

    __tablename__ = "board_flow_days"
    __table_args__ = (UniqueConstraint("day", "code"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    code: Mapped[str] = mapped_column(String(24))
    level: Mapped[str] = mapped_column(String(8), index=True)
    inflow: Mapped[float] = mapped_column(Float)


class BoardDay(Base):
    """One sector board's change on one trading day, for the rotation view (shared market data)."""

    __tablename__ = "board_days"
    __table_args__ = (UniqueConstraint("day", "code"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    code: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(64))
    level: Mapped[str] = mapped_column(String(8))
    pct: Mapped[float] = mapped_column(Float)


class SecurityName(Base):
    __tablename__ = "security_names"
    code: Mapped[str] = mapped_column(String(16), primary_key=True)
    name: Mapped[str] = mapped_column(String(64), index=True)


class AlertRule(Base):
    """kind: PRICE_BELOW / PRICE_ABOVE (code, threshold) / POSITION_SHARE_MAX / LEVERAGE_MAX /
    MAINT_RATIO_MIN / DAILY_DRAWDOWN_MAX (threshold as ratio, e.g. 0.4)."""

    __tablename__ = "alert_rules"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    code: Mapped[str] = mapped_column(String(16), default="")
    threshold: Mapped[float] = mapped_column(Float)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    note: Mapped[str] = mapped_column(String(128), default="")


class AlertEvent(Base):
    __tablename__ = "alert_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    rule_id: Mapped[int | None] = mapped_column(ForeignKey("alert_rules.id"), nullable=True)
    fired_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    fired_on: Mapped[date] = mapped_column(Date, index=True)
    message: Mapped[str] = mapped_column(Text)
    pushed: Mapped[bool] = mapped_column(Boolean, default=False)


class Signal(Base):
    """Inbound signal from an external strategy (quant interface). Never places orders."""

    __tablename__ = "signals"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    strategy: Mapped[str] = mapped_column(String(64))
    code: Mapped[str] = mapped_column(String(16))
    side: Mapped[str] = mapped_column(String(8))
    price: Mapped[float | None] = mapped_column(Float, nullable=True)
    qty: Mapped[float | None] = mapped_column(Float, nullable=True)
    reason: Mapped[str] = mapped_column(Text, default="")
    pushed: Mapped[bool] = mapped_column(Boolean, default=False)


class Plan(Base):
    """Pre-trade plan card (理由、止损、目标、时间止损)."""

    __tablename__ = "plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    code: Mapped[str] = mapped_column(String(16))
    buy_price: Mapped[float] = mapped_column(Float)
    stop_price: Mapped[float] = mapped_column(Float)
    target_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    time_stop: Mapped[date | None] = mapped_column(Date, nullable=True)
    reason: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="open")


class DailyReview(Base):
    """The close-of-day review for one day: the facts it was written from and the text."""

    __tablename__ = "daily_reviews"
    __table_args__ = (UniqueConstraint("user_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_utcnow)
    source: Mapped[str] = mapped_column(String(16))  # "ai" or "rules"
    model: Mapped[str] = mapped_column(String(64), default="")
    note: Mapped[str] = mapped_column(Text, default="")  # why the rules text was used, when AI was expected
    facts: Mapped[str] = mapped_column(Text)
    text: Mapped[str] = mapped_column(Text)


class UserSetting(Base):
    """Per-user preferences that are not alert rules, e.g. the broker's margin lines."""

    __tablename__ = "user_settings"
    __table_args__ = (UniqueConstraint("user_id", "key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    key: Mapped[str] = mapped_column(String(64))
    value: Mapped[str] = mapped_column(Text)  # sealed secrets are longer than plain settings
