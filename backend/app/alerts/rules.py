"""Evaluate the user's own alert rules. The platform never suggests trades; it only checks the
rules the user set (price levels, concentration, leverage, daily drawdown)."""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AlertEvent, AlertRule, User
from ..connections import load as load_connections
from .notifier import push

RULE_LABELS = {
    "PRICE_BELOW": "跌破提醒价",
    "PRICE_ABOVE": "突破提醒价",
    "POSITION_SHARE_MAX": "单票占比过高",
    "LEVERAGE_MAX": "杠杆过高",
    "MAINT_RATIO_MIN": "维持担保比例过低",
    "DAILY_DRAWDOWN_MAX": "今日亏损到上限",
}

DEFAULT_RULES = [
    ("POSITION_SHARE_MAX", "", 0.40, "单只股票不超过净资产 40%"),
    ("LEVERAGE_MAX", "", 1.50, "杠杆不超过 1.5 倍"),
    ("MAINT_RATIO_MIN", "", 1.50, "维持担保比例不低于 150%"),
    ("DAILY_DRAWDOWN_MAX", "", 0.02, "当日亏损不超过净资产 2%"),
]


def ensure_default_rules(s: Session, user: User) -> None:
    if s.scalar(select(AlertRule).where(AlertRule.user_id == user.id)):
        return
    for kind, code, th, note in DEFAULT_RULES:
        s.add(AlertRule(user_id=user.id, kind=kind, code=code, threshold=th, note=note))
    s.flush()


def evaluate(s: Session, user: User, positions: dict, today_pnl: float, quotes: dict[str, dict], today: date, send: bool = True) -> list[str]:
    """Return messages for rules that fire; each rule fires at most once per day."""
    fired_today = {e.rule_id for e in s.scalars(select(AlertEvent).where(AlertEvent.user_id == user.id, AlertEvent.fired_on == today))}
    m = positions["margin"]
    net = m.get("net_asset") or 0.0
    msgs = []
    conn = load_connections(s, user)
    for rule in s.scalars(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.enabled.is_(True))):
        if rule.id in fired_today:
            continue
        msg = None
        if rule.kind in ("PRICE_BELOW", "PRICE_ABOVE"):
            q = quotes.get(rule.code)
            if q and q.get("price"):
                p = q["price"]
                if rule.kind == "PRICE_BELOW" and p <= rule.threshold:
                    msg = f"{q.get('name', rule.code)}（{rule.code}）现价 {p:.2f}，已跌破你设的 {rule.threshold:.2f}"
                elif rule.kind == "PRICE_ABOVE" and p >= rule.threshold:
                    msg = f"{q.get('name', rule.code)}（{rule.code}）现价 {p:.2f}，已突破你设的 {rule.threshold:.2f}"
        elif rule.kind == "POSITION_SHARE_MAX":
            over = [p for p in positions["positions"] if (p.get("share_of_net") or 0) > rule.threshold]
            if over:
                top = over[0]
                msg = f"{top['name']} 占净资产 {top['share_of_net']:.0%}，超过你设的 {rule.threshold:.0%}"
        elif rule.kind == "LEVERAGE_MAX" and (m.get("leverage") or 0) > rule.threshold:
            msg = f"当前杠杆 {m['leverage']:.2f} 倍，超过你设的 {rule.threshold:.2f} 倍"
        elif rule.kind == "MAINT_RATIO_MIN" and m.get("maintenance_ratio") and m["maintenance_ratio"] < rule.threshold:
            msg = f"维持担保比例 {m['maintenance_ratio']:.0%}，低于你设的 {rule.threshold:.0%}"
        elif rule.kind == "DAILY_DRAWDOWN_MAX" and net and today_pnl < -rule.threshold * net:
            msg = f"今日亏损 {-today_pnl:,.0f} 元，已到你设的上限（净资产的 {rule.threshold:.1%}）。新开仓前先填检查单"
        if msg:
            title = f"[Antares] {RULE_LABELS.get(rule.kind, rule.kind)}"
            pushed = push(conn, title, msg) if send else False
            s.add(AlertEvent(user_id=user.id, rule_id=rule.id, fired_on=today, message=f"{title} {msg}", pushed=pushed))
            msgs.append(msg)
    s.flush()
    return msgs
