from datetime import date

from app.importers import merge_rows, parse_bridge_snapshot, parse_broker_export
from app.importers.broker_export import classify

HEADER = "成交日期\t证券代码\t证券名称\t操作\t成交数量\t成交均价\t成交金额\t发生金额\t手续费\t印花税\t其他杂费\t股份余额\n"


def tsv(lines: list[str]) -> bytes:
    return (HEADER + "\n".join(lines) + "\n").encode("gbk")


def test_classify_common_operations():
    assert classify("证券买入", -100) == "BUY"
    assert classify("证券卖出", 100) == "SELL"
    assert classify("银行转证券", 1000) == "DEPOSIT"
    assert classify("证券转银行", -1000) == "WITHDRAW"
    assert classify("银行返回码[0000]返回信息[交易成功]|转账成功", 500) == "DEPOSIT"
    assert classify("深圳融资融券担保品转出", 0) == "SHARE_OUT"
    assert classify("偿还融资利息", -3) == "INTEREST"
    assert classify("上海融资负债偿还", -100) == "MARGIN_REPAY"
    assert classify("通用回购逆回购", -1000) == "IGNORE"
    assert classify("股息红利差异扣税", -5) == "TAX"


def test_newest_first_export_is_replayed_in_order_and_unfilled_orders_skipped():
    data = tsv([
        "20260302\t123000\t新代码\t证券买入\t10000\t0.000\t0\t0\t0\t0\t0\t0",
        "20260211\t159920\t恒生ETF\t证券卖出\t10000\t1.215\t12150\t12149\t1\t0\t0\t0",
        "20260211\t159920\t恒生ETF\t证券买入\t10000\t1.210\t12100\t-12101\t1\t0\t0\t10000",
        "20260211\t159920\t恒生ETF\t证券卖出\t10000\t1.212\t12120\t12119\t1\t0\t0\t0",
        "20260210\t159920\t恒生ETF\t证券买入\t10000\t1.185\t11850\t-11851\t1\t0\t0\t10000",
    ])
    rows = parse_broker_export(data)
    assert [r.kind for r in rows] == ["BUY", "SELL", "BUY", "SELL"]  # chronological, bond subscription dropped
    assert rows[0].trade_date == date(2026, 2, 10)


def test_merge_keeps_legit_identical_fills_but_drops_cross_source_duplicates():
    one = tsv(["20260105\t600000\t浦发银行\t证券卖出\t100\t10.00\t1000\t995\t5\t0\t0\t0"] * 4)
    other = tsv(["20260105\t600000\t浦发银行\t证券卖出\t100\t10.00\t1000\t995\t5\t0\t0\t0"] * 2)
    merged = merge_rows(parse_broker_export(one), parse_broker_export(other))
    assert len(merged) == 4


def test_bridge_snapshot_parsing():
    rows, meta = parse_bridge_snapshot({
        "as_of": "2026-01-06",
        "account": {"total_asset": 100000.0, "total_liability": 20000.0, "available_funds": -5000.0},
        "trades": [
            {"accountType": "2", "stockCode": "600000", "stockName": "浦发银行", "entryPrice": "10.50", "entryCount": "200",
             "entryMoney": "2100.0", "entryDate": "2026-01-06", "opName": "卖出", "feeTotal": "0.0"},
            {"accountType": "2", "stockCode": "601398", "stockName": "工商银行", "entryMoney": "30.0", "entryDate": "2026-01-05",
             "opName": "派息", "remark": "每10股股息3元"},
        ],
    })
    assert rows[0].kind == "SELL" and rows[0].qty == 200 and rows[0].cash_delta == 2100.0
    assert rows[1].kind == "DIVIDEND" and rows[1].cash_delta == 30.0
    assert meta["total_liability"] == 20000.0 and meta["as_of"] == date(2026, 1, 6)


def test_name_only_margin_rows_match_coded_rows_from_another_source(app_env):
    """A margin export without codes and the investment-ledger feed must not double count one fill."""
    from datetime import date as _d

    from app import services
    from app.db import session_scope
    from app.importers.common import NormalizedRow

    def row(code):
        return NormalizedRow(trade_date=_d(2026, 9, 8), kind="BUY", code=code, name="中芯国际", qty=200, price=100.00,
                             amount=20000, cash_delta=-20000, source="x")

    with session_scope() as s:
        user = services.get_user(s)
        first = services.import_rows(s, user, [row("")])
        second = services.import_rows(s, user, [row("688981")])
        assert first["added"] == 1 and second["added"] == 0
        assert [e["code"] for e in services.load_events(s, user)] == ["688981"]


def test_names_written_differently_still_match():
    from app.importers.common import match_names, normalize_name

    assert normalize_name("恒生互联网ＥＴＦ (QDII)") == normalize_name("恒生互联网ETF")
    table = {"恒生互联网ETF万家": "159202", "恒生互联网ETF华夏": "513330", "恒生科技ETF": "513180", "贵州茅台": "600519"}
    got = match_names("恒生互联网ETF万家", table)
    assert got[0] == {"code": "159202", "name": "恒生互联网ETF万家", "exact": True}
    assert {m["code"] for m in got} >= {"513330"} and "600519" not in {m["code"] for m in got}
    near = match_names("恒生互联网科技ETF万家", table)  # the exchange's own short name differs from the fund site's
    assert near[0]["code"] == "159202" and not near[0]["exact"]
    assert match_names("平安银行", table) == []


def test_name_only_trades_get_a_code_from_a_near_exact_name(app_env):
    from datetime import date

    from app import services
    from app.db import session_scope
    from app.importers.common import NormalizedRow

    class Names:
        name = "fake"

        def code_by_name(self):
            return {"恒生互联网ETF万家": "159202", "恒生互联网ETF华夏": "513330", "恒生科技ETF": "513180"}

    app_env.set_provider(Names())
    row = lambda name, d: NormalizedRow(trade_date=date(2026, 3, d), kind="BUY", name=name, qty=100, price=1.0, amount=100, cash_delta=-100, source="x")
    with session_scope() as s:
        user = services.get_user(s)
        services.import_rows(s, user, [row("恒生互联网ＥＴＦ万家", 2), row("恒生互联网科技ETF万家", 3)])
        assert services.resolve_missing_codes(s, user) == 1  # full-width letters only: same name
        left = services.missing_codes(s, user)
        assert [m["name"] for m in left] == ["恒生互联网科技ETF万家"] and left[0]["candidates"][0]["code"] == "159202"


def test_statement_reads_the_same_from_text_utf8_and_excel():
    import io

    import pandas as pd

    line = "20260105\t600000\t浦发银行\t证券买入\t100\t10.00\t1000\t-1005\t5\t0\t0\t100"
    want = [(r.trade_date, r.kind, r.code, r.qty) for r in parse_broker_export(tsv([line]))]
    assert want == [(date(2026, 1, 5), "BUY", "600000", 100.0)]
    # UTF-8 (with BOM), comma-separated, dashed dates
    csv = (HEADER.replace("\t", ",") + line.replace("\t", ",").replace("20260105", "2026-01-05") + "\n").encode("utf-8-sig")
    assert [(r.trade_date, r.kind, r.code, r.qty) for r in parse_broker_export(csv)] == want
    # a real .xlsx with a title row above the header, codes and dates stored as Excel values
    cols = HEADER.strip().split("\t")
    vals = line.split("\t")
    frame = pd.DataFrame([["对账单 2026-01", *[""] * (len(cols) - 1)], cols, [pd.Timestamp("2026-01-05"), 600000, *vals[2:]]])
    buf = io.BytesIO()
    frame.to_excel(buf, header=False, index=False)
    assert [(r.trade_date, r.kind, r.code, r.qty) for r in parse_broker_export(buf.getvalue())] == want
    # a Shenzhen code saved as a number loses its zeros in Excel; they come back
    frame.iloc[2, 1] = 651
    buf = io.BytesIO()
    frame.to_excel(buf, header=False, index=False)
    assert parse_broker_export(buf.getvalue())[0].code == "000651"
