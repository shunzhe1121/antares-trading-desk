import httpx
import pytest


def test_sina_boards_parse_into_the_board_shape():
    from app.market.sources import parse_sina_boards, parse_sina_json

    raw = ('[{cate_type:"0",category:"new_blhy",name:"玻璃行业",avg_changeratio:"0.0054",netamount:"3518957637.64",'
           'ts_name:"福耀玻璃",ts_changeratio:"0.0412"},{cate_type:"0",category:"new_dlhy",name:"电力行业",'
           'avg_changeratio:"-0.0125",netamount:"-120000000",ts_name:"长江电力",ts_changeratio:"-0.005"}]').encode("gbk")
    rows = parse_sina_boards(parse_sina_json(raw))
    assert [r["name"] for r in rows] == ["玻璃行业", "电力行业"]
    assert rows[0]["pct"] == pytest.approx(0.0054) and rows[0]["inflow"] == pytest.approx(3518957637.64)
    assert rows[0]["leader"] == "福耀玻璃" and rows[0]["source"] == "新浪" and rows[1]["inflow"] < 0
    assert parse_sina_boards(parse_sina_json(raw), top=1, ascending=True)[0]["name"] == "电力行业"
    assert parse_sina_json(b"null") == [] and parse_sina_json(b'[{"category":"x"}]') == [{"category": "x"}]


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
