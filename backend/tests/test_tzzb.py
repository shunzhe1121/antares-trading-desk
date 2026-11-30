"""The 同花顺投资账本 link (app/tzzb.py) against a fake Tonghuashun: OAuth, MCP and the import."""
import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from fastapi.testclient import TestClient

ACCOUNTS = {"fund_key": [{"id": "111", "name": "股票账户", "param": "fundKey"}], "rzrq_fund_key": [{"id": "222", "name": "两融账户", "param": "rzrqFundKey"}],
            "manual_id": [], "fund_id": [], "cust_id": []}
POSITION = {"totalAsset": "120000.00", "totalLiability": "20000.00", "availableFunds": "5000.00",
            "holdings": [{"stockCode": "600519", "stockName": "贵州茅台", "holdQuantity": "100", "currentPrice": "1500"}]}
FILLS = [
    {"accountType": "1", "stockCode": "600519", "stockName": "贵州茅台", "entryPrice": "1480.0", "entryCount": "100", "entryMoney": "148000.0",
     "entryDate": "2026-03-02", "opName": "买入", "feeTotal": "5.0", "remark": ""},
    {"accountType": "2", "stockCode": "601318", "stockName": "中国平安", "entryPrice": "50.0", "entryCount": "200", "entryMoney": "10000.0",
     "entryDate": "2026-03-03", "opName": "卖出", "feeTotal": "5.0", "remark": ""},
]


class FakeTonghuashun:
    def __init__(self):
        self.refuse_register = False
        self.refresh_ok = True
        self.calls: list[str] = []
        self.registered_redirect = None
        self.token_n = 0

    def __call__(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path
        if path == "/oauth2/register":
            if self.refuse_register:
                return httpx.Response(403, json={"error": "access_denied", "error_description": "client not allowed"})
            body = json.loads(req.content)
            self.registered_redirect = body["redirect_uris"][0]
            return httpx.Response(201, json={"client_id": "cid-1", "client_secret": "secret-1", **body})
        if path == "/oauth2/token":
            form = parse_qs(req.content.decode())
            assert form["client_secret"] == ["secret-1"]
            if form["grant_type"] == ["authorization_code"]:
                assert form["code"] == ["the-code"] and form["code_verifier"][0]
            elif not self.refresh_ok:
                return httpx.Response(400, json={"error": "invalid_grant"})
            self.token_n += 1
            return httpx.Response(200, json={"access_token": f"at-{self.token_n}", "refresh_token": "rt", "expires_in": 3600})
        if path == "/oauth2/revoke":
            return httpx.Response(200)
        if path == "/mcp":
            assert req.headers["authorization"].startswith("Bearer at-")
            msg = json.loads(req.content)
            if msg["method"] == "initialize":
                return httpx.Response(200, json={"jsonrpc": "2.0", "id": msg["id"], "result": {}}, headers={"mcp-session-id": "sess"})
            if msg["method"].startswith("notifications/"):
                return httpx.Response(202)
            assert req.headers["mcp-session-id"] == "sess"
            name, args = msg["params"]["name"], msg["params"]["arguments"]
            self.calls.append(name)
            if name == "promptAccountSelection":
                out = ACCOUNTS
            elif name == "queryStockPosition":
                assert args == {"fundKey": "111", "rzrqFundKey": "222", "manualId": ""}
                out = POSITION
            else:
                page = int(args["page"])
                out = {"page": str(page), "maxPage": "2", "list": FILLS[page - 1:page]}
            # answered as an event stream, like the real server can
            data = json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": {"content": [{"type": "text", "text": json.dumps(out, ensure_ascii=False)}]}})
            return httpx.Response(200, text=f"event: message\ndata: {data}\n\n", headers={"content-type": "text/event-stream"})
        return httpx.Response(404)


@pytest.fixture()
def ths(app_env, monkeypatch):
    from app import tzzb

    fake = FakeTonghuashun()
    monkeypatch.setattr(tzzb, "transport", httpx.MockTransport(fake))
    return fake


def _connect(c: TestClient) -> None:
    url = c.post("/api/tzzb/connect", json={"origin": "http://localhost:3000"}).json()["url"]
    q = parse_qs(urlparse(url).query)
    assert url.startswith("https://tzzb.10jqka.com.cn/oauth2/authorize") and q["code_challenge_method"] == ["S256"] and q["client_id"] == ["cid-1"]
    r = c.get("/api/tzzb/callback", params={"state": q["state"][0], "code": "the-code"}, follow_redirects=False)
    assert r.headers["location"] == "/settings?tzzb=ok"


def test_connect_once_then_fills_arrive_by_themselves(ths):
    from app.main import app

    with TestClient(app) as c:
        assert c.get("/api/tzzb").json()["connected"] is False
        _connect(c)
        assert ths.registered_redirect == "http://localhost:3000/api/tzzb/callback"
        st = c.get("/api/tzzb").json()
        assert st["connected"] and st["schedule"] == "close"
        assert c.post("/api/tzzb/sync").json()["added"] == 2  # both pages of fills
        assert ths.calls == ["promptAccountSelection", "queryStockPosition", "queryMoneyHistory", "queryMoneyHistory"]
        assert c.post("/api/tzzb/sync").json()["added"] == 0  # overlapping windows never double count
        st = c.get("/api/tzzb").json()
        assert st["last_sync"] and st["last_error"] is None
        assert c.get("/api/dashboard").json()["margin"]["liability"] == 20000
        assert c.put("/api/tzzb", json={"schedule": "twice"}).json()["schedule"] == "twice"
        assert c.delete("/api/tzzb").json()["connected"] is False


def test_tokens_kept_out_of_the_page_and_stored_sealed(ths):
    from sqlalchemy import select

    from app.db import session_scope
    from app.main import app
    from app.models import UserSetting

    with TestClient(app) as c:
        _connect(c)
        assert "rt" not in json.dumps(c.get("/api/tzzb").json())
    with session_scope() as s:
        stored = {r.key: r.value for r in s.scalars(select(UserSetting).where(UserSetting.key.startswith("tzzb.")))}
    assert stored["tzzb.refresh_token"] != "rt" and stored["tzzb.client_secret"] != "secret-1"


def test_an_expired_link_asks_to_reconnect(ths):
    from app import tzzb
    from app.db import session_scope
    from app.main import app
    from app.services import get_user

    with TestClient(app) as c:
        _connect(c)
        with session_scope() as s:
            tzzb._set(s, get_user(s), expires_at="2000-01-01T00:00:00")  # force a refresh
        ths.refresh_ok = False
        r = c.post("/api/tzzb/sync")
        assert r.status_code == 400 and "重新连接" in r.json()["detail"]
        st = c.get("/api/tzzb").json()
        assert st["connected"] is False and "重新连接" in st["last_error"]


def test_a_refused_registration_says_so(ths):
    from app.main import app

    ths.refuse_register = True
    with TestClient(app) as c:
        r = c.post("/api/tzzb/connect", json={"origin": "http://localhost:3000"})
        assert r.status_code == 400 and "client not allowed" in r.json()["detail"]


def test_a_stale_or_forged_state_is_rejected(ths):
    from app.main import app

    with TestClient(app) as c:
        r = c.get("/api/tzzb/callback", params={"state": "made-up", "code": "the-code"}, follow_redirects=False)
        assert "tzzb=ok" not in r.headers["location"]
        assert c.get("/api/tzzb").json()["connected"] is False
