"""Parse broker statement exports (交割单 / 对账单).

Chinese broker exports are usually GBK tab-separated text with an .xls extension, and the column
names differ between brokers. Columns are matched by alias, so new formats mostly need only a new
alias, not new code.
"""
import io
import re
from datetime import datetime
from pathlib import Path

import pandas as pd

from .common import NormalizedRow, to_float

COLUMN_ALIASES = {
    "date": ["成交日期", "交收日期", "日期", "发生日期", "交易日期"],
    "time": ["成交时间"],
    "code": ["证券代码", "代码"],
    "name": ["证券名称", "名称"],
    "op": ["操作", "业务名称", "摘要", "备注"],
    "qty": ["成交数量", "发生数量"],
    "price": ["成交均价", "成交价格", "价格"],
    "amount": ["成交金额"],
    "cash": ["发生金额", "清算金额", "本次金额"],
    "commission": ["手续费", "佣金"],
    "stamp": ["印花税"],
    "other_fees": ["其他杂费", "过户费", "附加费", "交易所清算费"],
}

# Ordered (pattern, kind). First match wins.
OP_RULES: list[tuple[str, str]] = [
    (r"逆回购|回购|指定交易|配号|配售股份|中签股份下账|开放基金|基金申购", "IGNORE"),
    (r"配售缴款", "IGNORE"),  # cash for IPO shares; the cost is booked on 新股入账
    (r"新股入账", "BUY"),
    (r"担保品转入", "SHARE_IN"),
    (r"担保品转出", "SHARE_OUT"),
    (r"偿还融资利息|融资利息", "INTEREST"),
    (r"融资负债偿还|直接还款", "MARGIN_REPAY"),
    (r"卖券还款|融券卖出|证券卖出|^卖出", "SELL"),
    (r"融资买入|担保品买入|证券买入|^买入", "BUY"),
    (r"银行转证券|转入", "DEPOSIT"),
    (r"证券转银行|转出", "WITHDRAW"),
    (r"红利入账|股息入账|派息|红利发放", "DIVIDEND"),
    (r"扣税|红利税|缴税|资金下账", "TAX"),
    (r"利息归本|利息", "INTEREST"),
]


def _pick(cols: list[str], key: str) -> str | None:
    for alias in COLUMN_ALIASES[key]:
        if alias in cols:
            return alias
    return None


def classify(op: str, cash_delta: float) -> str:
    op = op.strip()
    if "转账成功" in op or "银行返回码" in op:
        return "DEPOSIT" if cash_delta > 0 else "WITHDRAW"
    for pattern, kind in OP_RULES:
        if re.search(pattern, op):
            return kind
    return "IGNORE"


XLSX_MAGIC, XLS_MAGIC = b"PK", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


def _decode(data: bytes) -> str:
    """UTF-8 first: it is strict, so GBK bytes fail it, while UTF-8 bytes often 'succeed' as GBK and turn
    into garbled column names. GB18030 covers GBK and the rare characters GBK lacks."""
    for enc in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("无法识别文件编码")


def read_table(data: bytes) -> pd.DataFrame:
    """A statement as a table of strings, from tab/comma text (most brokers, often named .xls) or a real
    Excel file (.xlsx, or old binary .xls). Title lines above the header row are skipped: the header is the
    first row that names a date column."""
    if data[:2] == XLSX_MAGIC or data[:8] == XLS_MAGIC:
        raw = pd.read_excel(io.BytesIO(data), header=None, dtype=str, engine="openpyxl" if data[:2] == XLSX_MAGIC else "xlrd")
    else:
        text = _decode(data)
        sep = "\t" if text.count("\t") > text.count(",") else ","
        width = max(len(line.split(sep)) for line in text.splitlines() if line.strip())
        raw = pd.read_csv(io.StringIO(text), sep=sep, dtype=str, header=None, names=range(width), skip_blank_lines=True)
    raw = raw.fillna("")
    dates = set(COLUMN_ALIASES["date"])
    head = next((i for i in range(min(len(raw), 30)) if dates & {str(v).strip() for v in raw.iloc[i]}), 0)
    df = raw.iloc[head + 1:].reset_index(drop=True)
    df.columns = [str(c).strip() for c in raw.iloc[head]]
    df = df.loc[:, [c for c in df.columns if c and not c.startswith("Unnamed")]]
    df = df.loc[:, ~df.columns.duplicated()]
    return df.apply(lambda col: col.astype(str).str.strip())


def _day(v) -> str:
    """YYYYMMDD from 20260302, 2026-03-02, 2026/3/2 or an Excel date ("2026-03-02 00:00:00"); "" otherwise."""
    m = re.match(r"\s*(\d{4})[-/.]?(\d{1,2})[-/.]?(\d{1,2})(?:\D|$)", str(v))
    return f"{m[1]}{int(m[2]):02d}{int(m[3]):02d}" if m else ""


def _code(v) -> str:
    """Six-digit security code; Excel keeps codes as numbers, so 651 or 651.0 is 000651."""
    m = re.fullmatch(r"(\d{1,6})(?:\.0+)?", str(v).strip())
    return m[1].zfill(6) if m else ""


def parse_broker_export(source: Path | bytes, account_label: str = "", source_name: str = "") -> list[NormalizedRow]:
    data = source.read_bytes() if isinstance(source, Path) else source
    name = source_name or (source.name if isinstance(source, Path) else "upload")
    df = read_table(data)
    cols = list(df.columns)
    c = {k: _pick(cols, k) for k in COLUMN_ALIASES}
    if not c["date"] or not c["op"]:
        raise ValueError(f"缺少日期或业务类型列：{cols}")

    df[c["date"]] = df[c["date"]].map(_day)
    # Exports are usually newest-first; flip to chronological order so `seq` reflects real order.
    dates = [d for d in df[c["date"]].astype(str) if re.fullmatch(r"\d{8}", d)]
    desc = sum(a > b for a, b in zip(dates, dates[1:]))
    asc = sum(a < b for a, b in zip(dates, dates[1:]))
    if desc > asc:
        df = df.iloc[::-1].reset_index(drop=True)

    rows: list[NormalizedRow] = []
    for seq, (_, r) in enumerate(df.iterrows()):
        raw_date = str(r[c["date"]])
        if not re.fullmatch(r"\d{8}", raw_date):
            continue
        cash = to_float(r[c["cash"]]) if c["cash"] else 0.0
        op_text = str(r[c["op"]])
        kind = classify(op_text, cash)
        if kind == "IGNORE":
            continue
        qty = abs(to_float(r[c["qty"]])) if c["qty"] else 0.0
        if kind in ("BUY", "SELL", "SHARE_IN", "SHARE_OUT") and qty == 0:
            continue  # cancelled orders, lottery numbers, etc.
        price = to_float(r[c["price"]]) if c["price"] else 0.0
        amount = abs(to_float(r[c["amount"]])) if c["amount"] else 0.0
        if kind in ("BUY", "SELL") and amount == 0:
            amount = round(qty * price, 2)
        fees = sum(abs(to_float(r[c[k]])) for k in ("commission", "stamp") if c[k])
        if c["other_fees"]:
            for alias in COLUMN_ALIASES["other_fees"]:
                if alias in cols:
                    fees += abs(to_float(r[alias]))
        if kind == "BUY" and "新股入账" in op_text:
            cash = 0.0
        elif kind in ("BUY", "SELL") and price == 0 and amount == 0:
            continue  # subscription orders (e.g. convertible-bond 申购) that did not fill
        code = _code(r[c["code"]]) if c["code"] else ""
        rows.append(
            NormalizedRow(
                trade_date=datetime.strptime(raw_date, "%Y%m%d").date(),
                trade_time=str(r[c["time"]]) if c["time"] and str(r[c["time"]]) not in ("nan", "0") else "",
                kind=kind,
                code=code,
                name=str(r[c["name"]]) if c["name"] else "",
                qty=qty,
                price=price,
                amount=amount,
                fees=round(fees, 2),
                cash_delta=cash,
                source=f"broker:{name}",
                account_label=account_label,
                note=op_text[:60],
                seq=seq,
            )
        )
    return rows
