import httpx
import pytest


def test_sina_boards_parse_into_the_board_shape():
    from app.market.sources import parse_sina_boards

    text = ('var S_Finance_bankuai_sinaindustry = {"new_blhy":"new_blhy,玻璃行业,19,13.06,0.07,0.54,100,200,sh600660,4.12,30.1,1.2,福耀玻璃",'
            '"new_dlhy":"new_dlhy,电力行业,60,8.1,-0.1,-1.25,100,200,sh600900,-0.5,28.0,-0.1,长江电力"}')
    rows = parse_sina_boards(text)
    assert [r["name"] for r in rows] == ["玻璃行业", "电力行业"]
    assert rows[0]["pct"] == pytest.approx(0.0054) and rows[0]["leader"] == "福耀玻璃" and rows[0]["source"] == "新浪"
    assert parse_sina_boards(text, top=1, ascending=True)[0]["name"] == "电力行业"


def test_eastmoney_moves_to_another_host_when_one_cuts_off(monkeypatch):
    from app.market import sources

    tried = []

    def fake_get(url, **kw):
        tried.append(url.split("/")[2])
        if url.startswith("https://push2.eastmoney.com"):
            raise httpx.RemoteProtocolError("Server disconnected without sending a response.")
        return httpx.Response(200, json={"data": {}}, request=httpx.Request("GET", url))

    monkeypatch.setattr(sources, "_get", fake_get)
    monkeypatch.setattr(sources, "_em_host", 0)
    sources._em("/api/qt/ulist.np/get")
    sources._em("/api/qt/ulist.np/get")
    assert tried == ["push2.eastmoney.com", "82.push2.eastmoney.com", "82.push2.eastmoney.com"]  # stays on the host that answered


def test_prices_never_come_from_the_delayed_host(monkeypatch):
    from app.market import sources

    tried = []

    def down(url, **kw):
        tried.append(url.split("/")[2])
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(sources, "_get", down)
    with pytest.raises(httpx.HTTPError):
        sources._em("/api/qt/ulist.np/get")
    assert sources.EM_DELAYED not in tried
    tried.clear()
    with pytest.raises(httpx.HTTPError):
        sources._em("/api/qt/clist/get", delayed_ok=True)
    assert tried[-1] == sources.EM_DELAYED


def test_boards_fall_back_to_sina_but_l1_does_not(monkeypatch):
    from app.market import sources

    monkeypatch.setattr(sources, "em_boards", lambda *a: (_ for _ in ()).throw(httpx.ConnectError("refused")))
    monkeypatch.setattr(sources, "sina_boards", lambda level, *a: [{"name": "玻璃行业", "pct": 0.01, "source": "新浪"}] if level != "l1" else [])
    chain = sources.market_chains()["boards"]
    chain.sources[0].fn = sources.em_boards
    chain.sources[1].fn = sources.sina_boards
    assert chain("l2")[0]["source"] == "新浪"
    assert not chain("l1")
