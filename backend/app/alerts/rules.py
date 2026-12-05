"""Evaluate the user's own alert rules. The platform never suggests trades; it only checks the
rules the user set (price levels, concentration, leverage, daily drawdown)."""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AlertEvent, AlertRule, User
from ..connections import load as load_connections
from ..engine.limits import at_limit_down
from .notifier import push

RULE_LABELS = {
    "PRICE_BELOW": "跌破提醒价",
    "PRICE_ABOVE": "突破提醒价",
    "POSITION_SHARE_MAX": "单票占比过高",
    "LEVERAGE_MAX": "杠杆过高",
    "MAINT_RATIO_MIN": "维持担保比例过低",
    "DAILY_DRAWDOWN_MAX": "今日亏损到上限",
    "DRAWDOWN_TIER": "回撤进入冷静期",
    "NEWS_KEYWORD": "快讯提到关键词",
    "NEWS_HOLDING": "快讯提到持仓",
    "MOVE_HOLDING": "持仓盘口异动",
}
# Rules that fire per batch of new items (news_alerts, move_alerts), not once a day (evaluate).
NEWS_KINDS = ("NEWS_KEYWORD", "NEWS_HOLDING")
BATCH_KINDS = NEWS_KINDS + ("MOVE_HOLDING",)

DEFAULT_RULES = [
    ("POSITION_SHARE_MAX", "", 0.40, "单只股票不超过净资产 40%"),
    ("LEVERAGE_MAX", "", 1.50, "杠杆不超过 1.5 倍"),
    ("MAINT_RATIO_MIN", "", 1.50, "维持担保比例不低于 150%"),
    ("DAILY_DRAWDOWN_MAX", "", 0.02, "当日亏损不超过净资产 2%"),
    ("DRAWDOWN_TIER", "", 0.10, "净资产距高点回撤 10% 进入冷静期"),
    ("NEWS_HOLDING", "", 0.0, "快讯里提到你持有的股票"),
    ("MOVE_HOLDING", "", 0.0, "你持有的股票出现急涨急跌、封板开板"),
]
FIRST_KINDS = {"POSITION_SHARE_MAX", "LEVERAGE_MAX", "MAINT_RATIO_MIN", "DAILY_DRAWDOWN_MAX"}  # defaults before offers were tracked


def ensure_default_rules(s: Session, user: User) -> None:
    """Give every user each default rule once: all of them on a new account, and a default added later the
    first time it runs after the update. A rule the user deleted is not brought back (the kinds already
    offered are kept in the `rule_kinds_offered` setting)."""
    from ..models import UserSetting

    row = s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == "rule_kinds_offered"))
    if row:
        offered = set(row.value.split(","))
    else:
        has_rules = s.scalar(select(AlertRule.id).where(AlertRule.user_id == user.id).limit(1)) is not None
        offered = set(FIRST_KINDS) if has_rules else set()
    have = set(s.scalars(select(AlertRule.kind).where(AlertRule.user_id == user.id)))
    new = [r for r in DEFAULT_RULES if r[0] not in offered]
    if not new and row:
        return
    for kind, code, th, note in new:
        if kind not in have:
            s.add(AlertRule(user_id=user.id, kind=kind, code=code, threshold=th, note=note))
        offered.add(kind)
    value = ",".join(sorted(offered))
    if row:
        row.value = value
    else:
        s.add(UserSetting(user_id=user.id, key="rule_kinds_offered", value=value))
    s.flush()


def evaluate(s: Session, user: User, positions: dict, today_pnl: float, quotes: dict[str, dict], today: date, send: bool = True,
             risk: dict | None = None) -> list[str]:
    """Return messages for rules that fire; each rule fires at most once per day. Every rule only reminds:
    nothing here stops a trade. `risk` is services.risk_payload (the drawdown tier), when known."""
    fired_today = {e.rule_id for e in s.scalars(select(AlertEvent).where(AlertEvent.user_id == user.id, AlertEvent.fired_on == today))}
    m = positions["margin"]
    net = m.get("net_asset") or 0.0
    msgs = []
    conn = load_connections(s, user)
    for rule in s.scalars(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.enabled.is_(True))):
        if rule.id in fired_today or rule.kind in BATCH_KINDS:
            continue
        msg = None
        if rule.kind in ("PRICE_BELOW", "PRICE_ABOVE"):
            q = quotes.get(rule.code)
            if q and q.get("price"):
                p = q["price"]
                if rule.kind == "PRICE_BELOW" and p <= rule.threshold:
                    msg = f"{q.get('name', rule.code)}（{rule.code}）现价 {p:.2f}，已跌破你设的 {rule.threshold:.2f}" + _cannot_sell(rule.code, q)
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
            msg = f"维持担保比例 {m['maintenance_ratio']:.0%}，低于你设的 {rule.threshold:.0%}" + _estimated(m)
        elif rule.kind == "DRAWDOWN_TIER" and risk and risk["state"] != "normal" and risk.get("prev_state") != risk["state"]:
            dd = abs(risk["drawdown"])
            if risk["state"] == "cooling":
                msg = f"净资产距高点回撤 {dd:.1%}，进入冷静期（你的规则：{risk['days_left']} 个交易日内不入金、不补仓，单笔风险减半）"
            else:
                msg = f"净资产距高点回撤 {dd:.1%}，到了只减不加线（你的规则：回撤收回到 {rule.threshold:.0%} 以内再加仓）"
        elif rule.kind == "DAILY_DRAWDOWN_MAX" and net and today_pnl < -rule.threshold * net:
            msg = f"今日亏损 {-today_pnl:,.0f} 元，已到你设的上限（净资产的 {rule.threshold:.1%}）。新开仓前先填检查单"
        if msg:
            title = f"[Antares] {RULE_LABELS.get(rule.kind, rule.kind)}"
            pushed = push(conn, title, msg) if send else False
            s.add(AlertEvent(user_id=user.id, rule_id=rule.id, fired_on=today, message=f"{title} {msg}", pushed=pushed))
            msgs.append(msg)
    s.flush()
    return msgs


def _cannot_sell(code: str, q: dict) -> str:
    """A stop alert that cannot be acted on right now says so: at the limit-down price there may be no buyers,
    and a suspended share does not trade."""
    if q.get("volume") == 0:
        return "。今天还没有成交，可能停牌，止损暂时无法执行"
    if q.get("prev_close") and at_limit_down(code, q.get("name", ""), q["price"], q["prev_close"]):
        return "。现价就是跌停价，可能卖不出去"
    return ""


def _estimated(m: dict) -> str:
    """Margin figures are rolled forward from the last broker figures (services.margin_payload); say how far."""
    if not m.get("as_of"):
        return ""
    if m.get("rolled_days"):
        return f"（估算：{m['as_of']} 校准后推了 {m['rolled_days']} 个交易日，以券商为准）"
    return f"（{m['as_of']} 校准）"


def news_alerts(s: Session, user: User, items: list[dict], held: dict[str, str], today: date, send: bool = True) -> list[str]:
    """Remind about new fast-news items that hit the user's own rules: a keyword they set (NEWS_KEYWORD, the
    word in `note`) or a share they hold (NEWS_HOLDING, tagged by the site). One message per rule per batch."""
    from ..engine.intel import matches

    msgs = []
    conn = load_connections(s, user)
    for rule in s.scalars(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.enabled.is_(True), AlertRule.kind.in_(NEWS_KINDS))):
        if rule.kind == "NEWS_KEYWORD":
            hit = [it for it in items if matches(it, rule.note)]
            head = f"快讯提到「{rule.note}」"
        else:
            hit = [it for it in items if set(it["stocks"]) & set(held)]
            head = "快讯提到你持有的 " + "、".join(sorted({held[c] for it in hit for c in it["stocks"] if c in held}))
        if hit:
            msgs.append(_batch(s, user, conn, rule, head, [f"{it['at']:%H:%M} {it['title']}" for it in hit], today, send))
    s.flush()
    return msgs


# Moves worth a push: sharp runs and drops, limit sealed or opened. Big orders alone come too often.
MOVE_PUSH = {8201, 8202, 8203, 8204, 4, 8, 16, 32}


def move_alerts(s: Session, user: User, moves: list[dict], held: dict[str, str], today: date, send: bool = True) -> list[str]:
    """Remind about intraday moves of shares the user holds (MOVE_HOLDING), one message per batch."""
    from ..market.sources import MOVE_TYPES

    rule = s.scalar(select(AlertRule).where(AlertRule.user_id == user.id, AlertRule.kind == "MOVE_HOLDING", AlertRule.enabled.is_(True)))
    hit = [m for m in moves if m["code"] in held and m["kind"] in MOVE_PUSH]
    if not rule or not hit:
        return []
    lines = [f"{m['time'][:5]} {held[m['code']]} {MOVE_TYPES[m['kind']]}" + (f" {m['pct']:+.2%}" if m.get("pct") is not None else "") for m in hit]
    msg = _batch(s, user, load_connections(s, user), rule, "你持有的股票盘口异动", lines, today, send)
    s.flush()
    return [msg]


def _batch(s: Session, user: User, conn, rule: AlertRule, head: str, lines: list[str], today: date, send: bool) -> str:
    """One push for a batch of items: the last five lines and how many more."""
    msg = head + "：\n" + "\n".join(lines[-5:]) + (f"\n…另有 {len(lines) - 5} 条" if len(lines) > 5 else "")
    title = f"[Antares] {RULE_LABELS[rule.kind]}"
    pushed = push(conn, title, msg) if send else False
    s.add(AlertEvent(user_id=user.id, rule_id=rule.id, fired_on=today, message=f"{title} {msg}", pushed=pushed))
    return msg
