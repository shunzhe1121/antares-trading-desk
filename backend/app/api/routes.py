from __future__ import annotations

import re
from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, File, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import connections, jobs, services, tzzb
from ..alerts.notifier import push, push_each
from ..alerts.rules import DEFAULT_RULES, RULE_LABELS, ensure_default_rules
from ..db import get_session
from ..importers import parse_bridge_snapshot, parse_broker_export
from ..models import AlertEvent, AlertRule, Plan, Signal
from ..clock import cn, today_cn
from ..market.provider import get_provider

router = APIRouter(prefix="/api")


def plain(payload: dict) -> JSONResponse:
    """Send a large payload of plain JSON types as it is. FastAPI otherwise walks every value through
    jsonable_encoder first, which took longer than computing the archive."""
    return JSONResponse(payload)


def ctx_for(s: Session, lookback: int = 400):
    user = services.get_user(s)
    return user, services.build_context(s, user, lookback_days=lookback)


@router.get("/health")
def health():
    return {"ok": True, "demo": get_provider().name == "demo"}


@router.get("/dashboard")
def dashboard(s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=60)
    return {**services.dashboard_payload(ctx, s, user), "prices": dict(jobs.refresh_state)}


@router.get("/positions")
def positions(s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=30)
    return services.positions_payload(ctx, s, user)


@router.get("/stock/{code}")
def stock(code: str, days: int = 180, s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=days + 20)
    return services.stock_payload(ctx, s, user, code, days)


@router.get("/versus")
def versus(period: str = "week", s: Session = Depends(get_session)):
    """Your P&L against the same money in the benchmark: week / month / year (to date) / all."""
    if period not in ("week", "month", "year", "all"):
        raise HTTPException(400, "period 只能是 week / month / year / all")
    lookback = {"week": 20, "month": 45, "year": 400}.get(period)
    if lookback is None:
        first = services.first_trade_day(s, services.get_user(s))
        lookback = (today_cn() - first).days + 10 if first else 400
    _, ctx = ctx_for(s, lookback=lookback)
    return services.versus_payload(ctx, period)


@router.get("/equity")
def equity(days: int = 365, s: Session = Depends(get_session)):
    """days <= 0: everything since the first imported trade."""
    if days <= 0:
        first = services.first_trade_day(s, services.get_user(s))
        days = (today_cn() - first).days + 5 if first else 365
    _, ctx = ctx_for(s, lookback=min(days, 5000))
    return plain(services.equity_payload(ctx))


@router.get("/leaks")
def leak_report(days: int = 365, s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=days)
    return plain(services.leaks_payload(ctx, s, user))


@router.get("/margin")
def margin(s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=10)
    return services.positions_payload(ctx, s, user)["margin"]


class BrokerMarginIn(BaseModel):
    liability: float
    maintenance_ratio: float  # 2.455 for 245.5%


@router.post("/margin/snapshot")
def margin_snapshot(body: BrokerMarginIn, s: Session = Depends(get_session)):
    try:
        return services.save_broker_margin(s, services.get_user(s), body.liability, body.maintenance_ratio)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ------------------------------------------------------------ import

@router.post("/import")
async def import_file(background: BackgroundTasks, file: UploadFile = File(...), s: Session = Depends(get_session)):
    data = await file.read()
    user = services.get_user(s)
    try:
        if file.filename.lower().endswith(".json"):
            rows, meta = parse_bridge_snapshot(data)
            result = services.import_rows(s, user, rows)
            if meta.get("total_asset"):
                services.save_snapshot(s, user, {**meta, "source": "bridge"})
        else:
            result = services.import_rows(s, user, parse_broker_export(data, source_name=file.filename))
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    result["codes_fixed"] = services.resolve_missing_codes(s, user)
    result["missing"] = services.missing_codes(s, user)  # the page asks for these right away
    # Commit now: background tasks run before the request's session closes, and SQLite would
    # otherwise lock the price download out while this transaction is still open.
    s.commit()
    background.add_task(jobs.refresh_prices)
    return result


@router.get("/archive")
def archive(s: Session = Depends(get_session)):
    user, ctx = ctx_for(s, lookback=60)
    return plain(services.archive_payload(ctx, s, user))


@router.get("/archive/{code}")
def archive_stock(code: str, s: Session = Depends(get_session)):
    return plain(services.archive_stock(s, services.get_user(s), code))


@router.get("/market/status")
def market_status(s: Session = Depends(get_session)):
    user = services.get_user(s)
    return {**services.market_status(s, user), "refresh": dict(jobs.refresh_state)}


@router.get("/market/mood")
def market_mood(s: Session = Depends(get_session)):
    return services.market_mood(s)


@router.get("/market/boards")
def market_boards(s: Session = Depends(get_session)):
    return services.market_boards(s, services.get_user(s))


@router.get("/market/history")
def market_history(s: Session = Depends(get_session)):
    return services.market_history(s)


@router.get("/reviews")
def reviews(s: Session = Depends(get_session)):
    from ..ai import llm

    user = services.get_user(s)
    return {"ai": llm.status(connections.load(s, user).llm), "items": services.reviews_list(s, user)}


@router.get("/reviews/{day}")
def review_get(day: date, s: Session = Depends(get_session)):
    r = services.review_get(s, services.get_user(s), day)
    if not r:
        raise HTTPException(404, "这一天还没有复盘")
    return r


@router.post("/reviews/{day}")
def review_generate(day: date, s: Session = Depends(get_session)):
    return services.generate_review(s, services.get_user(s), day)


@router.post("/prices/refresh")
def refresh_prices(background: BackgroundTasks):
    background.add_task(jobs.refresh_prices)
    return {"started": True}


@router.post("/sync")
def sync(background: BackgroundTasks):
    report = jobs.scan_inbox()
    background.add_task(jobs.refresh_prices)
    return report


# ------------------------------------------------------------ alerts

class RuleIn(BaseModel):
    kind: str
    code: str = ""
    threshold: float | None = None  # a guard rule left empty gets its default line back
    note: str = ""
    enabled: bool = True


class SettingsIn(BaseModel):
    daily_loss_pct: float | None = None
    daily_loss_enabled: bool | None = None
    margin_warn: float | None = None
    margin_call: float | None = None
    margin_rate: float | None = None
    risk_per_trade: float | None = None
    dd_cool: float | None = None
    cool_days: float | None = None
    dd_stop: float | None = None
    cap_single: float | None = None
    cap_single_weak: float | None = None
    cap_total_weak: float | None = None
    crowd_board_gain: float | None = None
    crowd_margin_pct: float | None = None
    color_convention: str | None = None


@router.get("/risk")
def risk(s: Session = Depends(get_session)):
    """The drawdown tier the account is in and the limits position sizing works with (the user's own rules)."""
    user = services.get_user(s)
    return services.risk_payload(s, user, services.market_env_cached(s, user))


@router.get("/intel/news")
def intel_news(before: str | None = None, q: str = "", held: bool = False, s: Session = Depends(get_session)):
    """Fast news, newest first; `before` pages back, `q` searches, `held` keeps items about the user's holdings."""
    return plain(services.news_payload(s, services.get_user(s), before, q.strip(), held))


@router.get("/intel/heat")
def intel_heat(days: int = 1, s: Session = Depends(get_session)):
    """Shares and boards by how many fast-news items mentioned them in the last 1 / 3 / 7 days."""
    if days not in (1, 3, 7):
        raise HTTPException(400, "days 只能是 1、3、7")
    return plain(services.heat_payload(s, services.get_user(s), days))


@router.get("/intel/flows")
def intel_flows(level: str = "l2", s: Session = Depends(get_session)):
    """Main-force net inflow by board: minute curves for the ends today, and 5 / 10-day totals."""
    if level not in ("l1", "l2", "concept"):
        raise HTTPException(400, "level 只能是 l1、l2、concept")
    return plain(services.flows_payload(s, services.get_user(s), level))


@router.get("/intel/moves")
def intel_moves(held: bool = True, s: Session = Depends(get_session)):
    """Today's intraday moves (盘口异动): the user's holdings by default, or the whole market."""
    return plain(services.moves_payload(s, services.get_user(s), held))


@router.get("/intel/billboard")
def intel_billboard(s: Session = Depends(get_session)):
    """The latest dragon-tiger list, holdings marked."""
    return plain(services.billboard_payload(s, services.get_user(s)))


@router.get("/intel/keywords")
def intel_keywords(s: Session = Depends(get_session)):
    """The user's news keywords with how many items mentioned each over 24 hours and 7 days."""
    return services.keyword_counts(s, services.get_user(s))


@router.get("/intel/crowding/{code}")
def intel_crowding(code: str, s: Session = Depends(get_session)):
    """The user's crowding rule checked for one share (plan cards)."""
    if not re.fullmatch(r"\d{6}", code):
        raise HTTPException(400, "需要 6 位股票代码")
    return services.crowding_payload(s, services.get_user(s), code)


@router.get("/intel/global")
def intel_global():
    """Outside markets beside the A-share day."""
    return {"items": services.get_provider().global_quotes()}


@router.get("/market/env")
def market_env(s: Session = Depends(get_session)):
    """The market environment card: rule 4's conditions and caps, and the readings beside them."""
    return plain(services.market_env_cached(s, services.get_user(s)))


@router.get("/risk/size")
def risk_size(buy: float, stop: float, s: Session = Depends(get_session)):
    """Shares to buy at `buy` with a stop at `stop`, by the user's single-trade risk and single-stock cap."""
    return services.position_size_payload(s, services.get_user(s), buy, stop)


@router.get("/settings")
def get_settings_api(s: Session = Depends(get_session)):
    return services.settings_payload(s, services.get_user(s))


@router.put("/settings")
def put_settings(body: SettingsIn, s: Session = Depends(get_session)):
    try:
        return services.update_settings(s, services.get_user(s), body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/rules")
def list_rules(s: Session = Depends(get_session)):
    user = services.get_user(s)
    ensure_default_rules(s, user)
    rules = s.scalars(select(AlertRule).where(AlertRule.user_id == user.id).order_by(AlertRule.id)).all()
    # Price lines may watch a share that is not (or no longer) held, so their current price comes from quotes, as in jobs.check_alerts.
    quotes = get_provider().quotes(sorted({r.code for r in rules if r.code})) if any(r.code for r in rules) else {}
    return {
        "kinds": RULE_LABELS,
        "rules": [{"id": r.id, "kind": r.kind, "label": RULE_LABELS.get(r.kind, r.kind), "code": r.code, "threshold": r.threshold,
                   "note": r.note, "enabled": r.enabled,
                   "price": (quotes.get(r.code) or {}).get("price") if r.code else None,
                   "name": (quotes.get(r.code) or {}).get("name") if r.code else None} for r in rules],
    }


@router.post("/rules")
def add_rule(body: RuleIn, s: Session = Depends(get_session)):
    if body.kind not in RULE_LABELS:
        raise HTTPException(400, "未知的规则类型")
    if body.kind.startswith("PRICE") and not body.code:
        raise HTTPException(400, "价格提醒需要股票代码")
    data = body.model_dump()
    if body.kind == "NEWS_KEYWORD":
        data["note"] = body.note.strip()[:40]
        if not data["note"]:
            raise HTTPException(400, "关键词提醒需要一个关键词")
        data["threshold"] = 0.0
    if data["threshold"] is None:
        default = next((th for kind, _, th, _ in DEFAULT_RULES if kind == body.kind), None)
        if default is None:
            raise HTTPException(400, "需要填一个数")
        data["threshold"] = default
    user = services.get_user(s)
    r = AlertRule(user_id=user.id, **data)
    s.add(r)
    s.flush()
    return {"id": r.id}


@router.patch("/rules/{rule_id}")
def update_rule(rule_id: int, body: RuleIn, s: Session = Depends(get_session)):
    user = services.get_user(s)
    r = s.get(AlertRule, rule_id)
    if not r or r.user_id != user.id:
        raise HTTPException(404)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(r, k, v)
    return {"ok": True}


@router.delete("/rules/{rule_id}")
def delete_rule(rule_id: int, s: Session = Depends(get_session)):
    user = services.get_user(s)
    r = s.get(AlertRule, rule_id)
    if not r or r.user_id != user.id:
        raise HTTPException(404)
    s.delete(r)
    return {"ok": True}


@router.get("/alerts")
def alert_log(limit: int = 50, s: Session = Depends(get_session)):
    user = services.get_user(s)
    evs = s.scalars(select(AlertEvent).where(AlertEvent.user_id == user.id).order_by(AlertEvent.fired_at.desc()).limit(limit)).all()
    return [{"at": cn(e.fired_at).isoformat(), "message": e.message, "pushed": e.pushed} for e in evs]


@router.post("/alerts/check")
def alerts_check():
    return {"fired": jobs.check_alerts(force=True)}


class ConnectionsIn(BaseModel):
    """Left out = unchanged; "" = clear. Secrets are write-only: GET never returns them."""

    wecom: str | None = None
    feishu: str | None = None
    llm_provider: str | None = None
    llm_base_url: str | None = None
    llm_model: str | None = None
    llm_api_key: str | None = None
    push_close_review: bool | None = None
    push_weekly: bool | None = None


class TzzbConnectIn(BaseModel):
    origin: str  # the address the desk is open at; Tonghuashun sends the browser back there


class TzzbIn(BaseModel):
    schedule: str


def _tzzb_fail(exc: tzzb.TzzbError):
    raise HTTPException(400, str(exc)) from exc


@router.get("/tzzb")
def tzzb_status(s: Session = Depends(get_session)):
    return tzzb.status(s, services.get_user(s))


@router.post("/tzzb/connect")
def tzzb_connect(body: TzzbConnectIn, s: Session = Depends(get_session)):
    origin = body.origin.rstrip("/")
    if not origin.startswith(("http://", "https://")):
        raise HTTPException(400, "地址不对")
    try:
        return {"url": tzzb.start(s, services.get_user(s), f"{origin}/api/tzzb/callback")}
    except tzzb.TzzbError as exc:
        _tzzb_fail(exc)


@router.get("/tzzb/callback")
def tzzb_callback(state: str = "", code: str = "", error: str = "", error_description: str = "", s: Session = Depends(get_session)):
    from urllib.parse import quote

    from fastapi.responses import RedirectResponse

    if error or not code:
        return RedirectResponse(f"/settings?tzzb={quote(error_description or error or '没有完成授权')}")
    try:
        tzzb.finish(s, services.get_user(s), state, code)
    except tzzb.TzzbError as exc:
        return RedirectResponse(f"/settings?tzzb={quote(str(exc))}")
    return RedirectResponse("/settings?tzzb=ok")


@router.post("/tzzb/sync")
def tzzb_sync(s: Session = Depends(get_session)):
    try:
        result = tzzb.sync(s, services.get_user(s))
    except tzzb.TzzbError as exc:
        s.commit()  # keep last_error
        _tzzb_fail(exc)
    jobs.refresh_prices_soon()
    return result


@router.put("/tzzb")
def tzzb_update(body: TzzbIn, s: Session = Depends(get_session)):
    try:
        tzzb.set_schedule(s, services.get_user(s), body.schedule)
    except tzzb.TzzbError as exc:
        _tzzb_fail(exc)
    return tzzb.status(s, services.get_user(s))


@router.delete("/tzzb")
def tzzb_disconnect(s: Session = Depends(get_session)):
    tzzb.disconnect(s, services.get_user(s))
    return tzzb.status(s, services.get_user(s))


@router.get("/connections")
def get_connections(s: Session = Depends(get_session)):
    return connections.payload(s, services.get_user(s))


@router.put("/connections")
def put_connections(body: ConnectionsIn, s: Session = Depends(get_session)):
    try:
        return connections.update(s, services.get_user(s), body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/connections/signal-key")
def make_signal_key(s: Session = Depends(get_session)):
    """A new key for POST /api/signals. Shown this once; the previous key stops working."""
    key = connections.new_signal_key(s, services.get_user(s))
    return {"key": key}


@router.delete("/connections/signal-key")
def drop_signal_key(s: Session = Depends(get_session)):
    connections.clear_signal_key(s, services.get_user(s))
    return {"ok": True}


@router.post("/push/test")
def push_test(s: Session = Depends(get_session)):
    conn = connections.load(s, services.get_user(s))
    if not (conn.wecom or conn.feishu):
        raise HTTPException(400, "还没有填企业微信或飞书机器人的地址")
    sent = push_each(conn, "[Antares] 测试消息", "推送通道正常。")
    failed = [{"wecom": "企业微信", "feishu": "飞书"}[k] for k, ok in sent.items() if not ok]
    if failed:
        raise HTTPException(502, "、".join(failed) + "没有收到：检查地址是否完整，飞书机器人别开签名校验")
    return {"sent": sent}


@router.post("/connections/llm/test")
def llm_test(s: Session = Depends(get_session)):
    """One tiny request to the saved model, to check the address, model name and key before the close."""
    import time

    from ..ai import llm

    cfg = connections.load(s, services.get_user(s)).llm
    if not cfg.ready:
        raise HTTPException(400, "先填好接口格式、模型名和 API Key 并保存")
    t0 = time.monotonic()
    try:
        reply = llm.complete(cfg, "你是连接测试。只回复：收到", "测试", max_tokens=16)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))
    return {"ok": True, "ms": round((time.monotonic() - t0) * 1000), "reply": reply[:40]}


@router.get("/weekly")
def weekly(send: bool = False):
    return {"text": jobs.weekly_report(send=send)}


# ------------------------------------------------------------ plans (pre-trade cards)

class PlanIn(BaseModel):
    code: str
    buy_price: float
    stop_price: float
    target_price: float | None = None
    time_stop: date | None = None
    reason: str = ""


@router.get("/plans")
def list_plans(s: Session = Depends(get_session)):
    user = services.get_user(s)
    rows = s.scalars(select(Plan).where(Plan.user_id == user.id).order_by(Plan.created_at.desc()).limit(50)).all()
    return [{"id": p.id, "code": p.code, "buy_price": p.buy_price, "stop_price": p.stop_price, "target_price": p.target_price,
             "time_stop": p.time_stop.isoformat() if p.time_stop else None, "reason": p.reason, "status": p.status,
             "created_at": cn(p.created_at).isoformat()} for p in rows]


@router.post("/plans")
def add_plan(body: PlanIn, s: Session = Depends(get_session)):
    if body.stop_price >= body.buy_price:
        raise HTTPException(400, "止损价必须低于买入价")
    user = services.get_user(s)
    p = Plan(user_id=user.id, **body.model_dump())
    s.add(p)
    # A plan also creates a stop-loss price alert so the plan is enforced by a push.
    s.add(AlertRule(user_id=user.id, kind="PRICE_BELOW", code=body.code, threshold=body.stop_price, note=f"计划止损：{body.reason[:40]}"))
    if body.target_price:
        s.add(AlertRule(user_id=user.id, kind="PRICE_ABOVE", code=body.code, threshold=body.target_price, note="计划目标价"))
    s.flush()
    return {"id": p.id}


# ------------------------------------------------------------ quant interface

class SignalIn(BaseModel):
    strategy: str
    code: str
    side: str  # buy / sell
    price: float | None = None
    qty: float | None = None
    reason: str = ""


@router.post("/signals")
def receive_signal(body: SignalIn, x_api_key: str = Header(default=""), s: Session = Depends(get_session)):
    """Receive a signal from your own strategy and push it to the phone. Never places an order."""
    user = connections.user_for_signal_key(s, x_api_key)
    if not user:
        raise HTTPException(401, "密钥不对，或者还没在设置页生成")
    if body.side not in ("buy", "sell"):
        raise HTTPException(400, "side 只能是 buy 或 sell")
    sig = Signal(user_id=user.id, **body.model_dump())
    side = "买入" if body.side == "buy" else "卖出"
    sig.pushed = push(connections.load(s, user), f"[Antares] 策略信号 · {body.strategy}",
                      f"{side} {body.code}" + (f" @ {body.price}" if body.price else "") + (f"，{body.reason}" if body.reason else "") + "\n（仅提醒，需手动下单）")
    s.add(sig)
    s.flush()
    return {"id": sig.id, "pushed": sig.pushed}


@router.get("/signals")
def list_signals(s: Session = Depends(get_session)):
    user = services.get_user(s)
    rows = s.scalars(select(Signal).where(Signal.user_id == user.id).order_by(Signal.received_at.desc()).limit(50)).all()
    return [{"at": cn(r.received_at).isoformat(), "strategy": r.strategy, "code": r.code, "side": r.side, "price": r.price, "reason": r.reason} for r in rows]


# ---------------------------------------------------------------- data upkeep

@router.get("/codes/missing")
def missing_codes(s: Session = Depends(get_session)):
    """Names in the trade records that came without a stock code, so prices can't be looked up."""
    return services.missing_codes(s, services.get_user(s))


class CodeIn(BaseModel):
    name: str
    code: str


@router.post("/codes")
def assign_code(body: CodeIn, background: BackgroundTasks, s: Session = Depends(get_session)):
    try:
        n = services.assign_code(s, services.get_user(s), body.name, body.code)
    except ValueError as e:
        raise HTTPException(400, str(e))
    s.commit()  # before the download: background tasks run while this request's session is still open (see import_file)
    background.add_task(jobs.refresh_prices)
    return {"fixed": n}


class ClearIn(BaseModel):
    confirm: str


@router.post("/data/clear")
def clear_data(body: ClearIn, s: Session = Depends(get_session)):
    """Delete the user's imported trades, account snapshots, reviews, alert log and signals. Rules, plan
    cards and settings stay. Needs the confirmation word, so a stray request can't wipe the records."""
    if body.confirm != "清空":
        raise HTTPException(400, "需要确认")
    return services.clear_trading_data(s, services.get_user(s))
