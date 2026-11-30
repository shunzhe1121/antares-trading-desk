"""Direct link to 同花顺投资账本 (Tonghuashun investment ledger), so fills, holdings and margin debt arrive by
themselves instead of through a daily broker export.

The ledger is an MCP server behind OAuth 2.1. Antares registers itself as a client the first time a user
connects (dynamic client registration), the user signs in once on Tonghuashun's page, and the refresh token
keeps the link alive. Syncing reads the same three tools the Claude bridge used (docs/bridge.md) and feeds the
result through the same parser, so both routes import identical rows and duplicates are skipped either way.

Per user, in user_settings under "tzzb.": the client registration, the tokens (sealed with app/vault.py), the
sync schedule and the outcome of the last sync."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import secrets
import threading
import time
from datetime import datetime, timedelta
from urllib.parse import urlencode

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .clock import now_cn, today_cn
from .models import User, UserSetting
from .vault import seal, unseal

log = logging.getLogger(__name__)

BASE = "https://tzzb.10jqka.com.cn"
MCP_URL = f"{BASE}/mcp"
AUTHORIZE, TOKEN, REGISTER, REVOKE = (f"{BASE}/oauth2/{p}" for p in ("authorize", "token", "register", "revoke"))
CLIENT_NAME = "Antares Trading Desk"
PREFIX = "tzzb."
SEALED = {"client_secret", "access_token", "refresh_token"}
# "close": synced at the start of jobs.after_close, so the close review already sees the day's fills;
# "twice": also at the midday break (jobs.midday_sync). The ledger only knows what Tonghuashun has fetched from
# the broker, so its own lastSyncTime is the real limit on freshness.
SCHEDULES = ("close", "twice", "off")
FIRST_SYNC_DAYS, SYNC_DAYS = 60, 7  # overlapping windows are fine: import_rows skips fills it already has
PENDING_TTL = 600.0

transport: httpx.BaseTransport | None = None  # tests swap in a MockTransport


class TzzbError(Exception):
    """Shown to the user as is."""


def _http() -> httpx.Client:
    return httpx.Client(timeout=httpx.Timeout(20.0, connect=8.0), transport=transport, follow_redirects=False)


# ---------------------------------------------------------------- storage

def _rows(s: Session, user: User) -> dict[str, UserSetting]:
    rows = s.scalars(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key.startswith(PREFIX)))
    return {r.key[len(PREFIX):]: r for r in rows}


def _get(s: Session, user: User, name: str) -> str:
    row = _rows(s, user).get(name)
    if not row:
        return ""
    return unseal(row.value) if name in SEALED else row.value


def _set(s: Session, user: User, **values: str | None) -> None:
    rows = _rows(s, user)
    for name, value in values.items():
        row = rows.get(name)
        if value is None:
            if row:
                s.delete(row)
            continue
        stored = seal(value) if name in SEALED else value
        if row:
            row.value = stored
        else:
            s.add(UserSetting(user_id=user.id, key=PREFIX + name, value=stored))
    s.flush()


def status(s: Session, user: User) -> dict:
    return {
        "connected": bool(_get(s, user, "refresh_token") or _get(s, user, "access_token")),
        "schedule": _get(s, user, "schedule") or "close",
        "last_sync": _get(s, user, "last_sync") or None,
        "last_result": json.loads(_get(s, user, "last_result") or "null"),
        "last_error": _get(s, user, "last_error") or None,
    }


def set_schedule(s: Session, user: User, schedule: str) -> None:
    if schedule not in SCHEDULES:
        raise TzzbError("未知的同步频率")
    _set(s, user, schedule=schedule)


# ---------------------------------------------------------------- OAuth

_pending: dict[str, tuple[int, str, str, float]] = {}  # state -> (user id, PKCE verifier, redirect URI, when)
_pending_lock = threading.Lock()


def _register(s: Session, user: User, redirect_uri: str) -> tuple[str, str]:
    """Register this desk as an OAuth client for this redirect address (again if the address changed, e.g.
    opening the desk from a phone over Tailscale instead of localhost)."""
    if _get(s, user, "redirect_uri") == redirect_uri and _get(s, user, "client_id"):
        return _get(s, user, "client_id"), _get(s, user, "client_secret")
    body = {"client_name": CLIENT_NAME, "redirect_uris": [redirect_uri], "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"], "token_endpoint_auth_method": "client_secret_post"}
    with _http() as h:
        r = h.post(REGISTER, json=body)
    if r.status_code >= 400:
        log.warning("tzzb client registration refused: %s %s", r.status_code, r.text[:300])
        raise TzzbError(f"同花顺没有接受这个应用的注册（{r.status_code}）：{_reason(r)}")
    got = r.json()
    if not got.get("client_id"):
        raise TzzbError("同花顺的注册回应里没有客户端编号")
    _set(s, user, client_id=got["client_id"], client_secret=got.get("client_secret") or "", redirect_uri=redirect_uri)
    return got["client_id"], got.get("client_secret") or ""


def start(s: Session, user: User, redirect_uri: str) -> str:
    """The Tonghuashun sign-in page to send the browser to."""
    client_id, _ = _register(s, user, redirect_uri)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(24)
    with _pending_lock:
        now = time.monotonic()
        for k in [k for k, v in _pending.items() if now - v[3] > PENDING_TTL]:
            del _pending[k]
        _pending[state] = (user.id, verifier, redirect_uri, now)
    query = {"response_type": "code", "client_id": client_id, "redirect_uri": redirect_uri, "state": state,
             "code_challenge": challenge, "code_challenge_method": "S256", "resource": BASE}
    return f"{AUTHORIZE}?{urlencode(query)}"


def finish(s: Session, user: User, state: str, code: str) -> None:
    """Back from the sign-in page: trade the code for tokens."""
    with _pending_lock:
        pending = _pending.pop(state, None)
    if not pending or pending[0] != user.id or time.monotonic() - pending[3] > PENDING_TTL:
        raise TzzbError("这次授权已过期，请在设置页重新连接")
    _, verifier, redirect_uri, _ = pending
    _token_request(s, user, {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri, "code_verifier": verifier})


def _token_request(s: Session, user: User, form: dict) -> str:
    form = {**form, "client_id": _get(s, user, "client_id"), "client_secret": _get(s, user, "client_secret"), "resource": BASE}
    with _http() as h:
        r = h.post(TOKEN, data=form)
    if r.status_code >= 400:
        if form["grant_type"] == "refresh_token":
            _set(s, user, access_token=None, refresh_token=None, expires_at=None)
            raise TzzbError("同花顺的授权已失效，请在设置页重新连接")
        raise TzzbError(f"同花顺没有发放授权（{r.status_code}）：{_reason(r)}")
    tok = r.json()
    expires = now_cn() + timedelta(seconds=int(tok.get("expires_in") or 3600))
    _set(s, user, access_token=tok["access_token"], refresh_token=tok.get("refresh_token") or _get(s, user, "refresh_token") or None,
         expires_at=expires.isoformat(timespec="seconds"))
    return tok["access_token"]


def _access_token(s: Session, user: User) -> str:
    token = _get(s, user, "access_token")
    expires = _get(s, user, "expires_at")
    if token and expires and now_cn() + timedelta(seconds=60) < datetime.fromisoformat(expires):
        return token
    refresh = _get(s, user, "refresh_token")
    if not refresh:
        raise TzzbError("还没有连接同花顺投资账本")
    return _token_request(s, user, {"grant_type": "refresh_token", "refresh_token": refresh})


def disconnect(s: Session, user: User) -> None:
    refresh = _get(s, user, "refresh_token")
    if refresh:
        try:
            with _http() as h:
                h.post(REVOKE, data={"token": refresh, "token_type_hint": "refresh_token",
                                     "client_id": _get(s, user, "client_id"), "client_secret": _get(s, user, "client_secret")})
        except httpx.HTTPError as exc:  # the local tokens go either way
            log.info("tzzb revoke failed: %s", exc)
    _set(s, user, access_token=None, refresh_token=None, expires_at=None, last_error=None)


def _reason(r: httpx.Response) -> str:
    try:
        j = r.json()
        return str(j.get("error_description") or j.get("error") or j)[:120]
    except ValueError:
        return r.text[:120] or r.reason_phrase


# ---------------------------------------------------------------- MCP

class _Mcp:
    """Just enough of MCP over streamable HTTP: initialize once, then tools/call. Answers may come as plain JSON
    or as a server-sent event stream."""

    def __init__(self, token: str):
        self.h = _http()
        self.headers = {"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"}
        self.next_id = 0
        self._rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": CLIENT_NAME, "version": "1"}})
        self.h.post(MCP_URL, json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers=self.headers)

    def _rpc(self, method: str, params: dict) -> dict:
        self.next_id += 1
        r = self.h.post(MCP_URL, json={"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params}, headers=self.headers)
        if r.status_code == 401:
            raise TzzbError("同花顺的授权已失效，请在设置页重新连接")
        r.raise_for_status()
        if sid := r.headers.get("mcp-session-id"):
            self.headers["Mcp-Session-Id"] = sid
        msg = _jsonrpc_answer(r)
        if "error" in msg:
            raise TzzbError(f"投资账本返回错误：{msg['error'].get('message', msg['error'])}")
        return msg.get("result", {})

    def call(self, tool: str, **args: str) -> dict:
        res = self._rpc("tools/call", {"name": tool, "arguments": args})
        text = "".join(c.get("text", "") for c in res.get("content", []) if c.get("type") == "text")
        if res.get("isError"):
            raise TzzbError(f"投资账本 {tool} 出错：{text[:120]}")
        return json.loads(text) if text else {}

    def close(self):
        self.h.close()


def _jsonrpc_answer(r: httpx.Response) -> dict:
    if "text/event-stream" in r.headers.get("content-type", ""):
        for line in r.text.splitlines():
            if line.startswith("data:"):
                msg = json.loads(line[5:].strip())
                if "result" in msg or "error" in msg:
                    return msg
        return {}
    return r.json()


# ---------------------------------------------------------------- sync

def fetch_snapshot(s: Session, user: User, days: int) -> dict:
    """Everything one sync reads, in the bridge's JSON shape (docs/bridge.md)."""
    mcp = _Mcp(_access_token(s, user))
    try:
        groups = mcp.call("promptAccountSelection", scope="all")
        ids = {param: ",".join(a["id"] for a in groups.get(group) or []) for group, param in
               (("fund_key", "fundKey"), ("rzrq_fund_key", "rzrqFundKey"), ("manual_id", "manualId"))}
        if not any(ids.values()):
            raise TzzbError("投资账本里没有股票账户")
        pos = mcp.call("queryStockPosition", **ids)
        start = (today_cn() - timedelta(days=days)).strftime("%Y%m%d")
        trades, page, last = [], 1, 1
        while page <= last and page <= 50:
            got = mcp.call("queryMoneyHistory", page=str(page), count="200", startDate=start, endDate=today_cn().strftime("%Y%m%d"), **ids)
            trades += got.get("list") or []
            last = int(got.get("maxPage") or 1)
            page += 1
    finally:
        mcp.close()
    return {"as_of": today_cn().isoformat(),
            "account": {"total_asset": pos.get("totalAsset"), "total_liability": pos.get("totalLiability"), "available_funds": pos.get("availableFunds")},
            "positions": pos.get("holdings") or [], "trades": trades}


def sync(s: Session, user: User) -> dict:
    """Pull recent fills and today's account totals, import them, and remember how it went."""
    from . import services
    from .importers import parse_bridge_snapshot

    days = SYNC_DAYS if _get(s, user, "last_sync") else FIRST_SYNC_DAYS
    try:
        rows, meta = parse_bridge_snapshot(fetch_snapshot(s, user, days))
        result = services.import_rows(s, user, rows, window=(today_cn() - timedelta(days=days), today_cn()))
        if meta.get("total_asset"):
            services.save_snapshot(s, user, {**meta, "source": "tzzb"})
        services.resolve_missing_codes(s, user)
    except (TzzbError, httpx.HTTPError, ValueError, KeyError) as exc:
        msg = str(exc) if isinstance(exc, TzzbError) else f"同步失败：{type(exc).__name__}"
        log.warning("tzzb sync failed: %s", exc)
        _set(s, user, last_error=msg)
        raise TzzbError(msg) from exc
    _set(s, user, last_sync=now_cn().isoformat(timespec="minutes"), last_result=json.dumps(result), last_error=None)
    return result
