"""Parse snapshots written by the Claude bridge task (同花顺投资账本 MCP → JSON).

Expected JSON (see docs/bridge.md):
{
  "as_of": "2026-11-27",
  "account": {"total_asset": 0, "total_liability": 0, "available_funds": 0},
  "positions": [ ...queryStockPosition.holdings... ],
  "trades": [ ...queryMoneyHistory.list... ]
}
"""
import json
from datetime import datetime
from pathlib import Path

from .common import NormalizedRow, to_float
from ..clock import today_cn

OP_MAP = {"买入": "BUY", "卖出": "SELL", "派息": "DIVIDEND", "缴税": "TAX", "红利": "DIVIDEND"}


def parse_bridge_snapshot(source: Path | bytes | dict) -> tuple[list[NormalizedRow], dict]:
    if isinstance(source, Path):
        payload = json.loads(source.read_text(encoding="utf-8"))
    elif isinstance(source, bytes):
        payload = json.loads(source.decode("utf-8"))
    else:
        payload = source

    rows: list[NormalizedRow] = []
    for t in payload.get("trades", []):
        kind = OP_MAP.get(str(t.get("opName", "")).strip())
        if not kind:
            continue
        d = datetime.strptime(t["entryDate"], "%Y-%m-%d").date()
        qty = abs(to_float(t.get("entryCount")))
        price = to_float(t.get("entryPrice"))
        money = abs(to_float(t.get("entryMoney") or t.get("entryCost")))
        fees = to_float(t.get("feeTotal"))
        # Zero-price fills are collateral transfers between the cash and margin accounts, not trades.
        if kind in ("BUY", "SELL") and (qty == 0 or price == 0):
            continue
        cash = {"BUY": -(money + fees), "SELL": money - fees, "DIVIDEND": money, "TAX": -money}[kind]
        rows.append(
            NormalizedRow(
                trade_date=d,
                kind=kind,
                code=str(t.get("stockCode", "")),
                name=str(t.get("stockName", "")),
                qty=qty,
                price=price,
                amount=money if kind in ("BUY", "SELL") else 0.0,
                fees=fees,
                cash_delta=round(cash, 2),
                source="mcp:tzzb",
                account_label="margin" if str(t.get("accountType")) == "2" else "cash",
                note=str(t.get("remark", ""))[:60],
            )
        )

    acc = payload.get("account", {})
    as_of = payload.get("as_of")
    meta = {
        "as_of": datetime.strptime(as_of, "%Y-%m-%d").date() if as_of else today_cn(),
        "total_asset": to_float(acc.get("total_asset")),
        "total_liability": to_float(acc.get("total_liability")),
        "cash": to_float(acc.get("available_funds")),
        "positions": payload.get("positions", []),
    }
    return rows, meta
