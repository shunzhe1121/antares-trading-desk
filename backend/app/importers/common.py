"""Shared normalized row type and cross-source de-duplication."""
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date

TRADE_KINDS = {"BUY", "SELL"}
CASH_KINDS = {"DEPOSIT", "WITHDRAW", "DIVIDEND", "TAX", "INTEREST", "FEE", "MARGIN_REPAY"}
SHARE_KINDS = {"SHARE_IN", "SHARE_OUT"}
# Treasury reverse repos (Shenzhen 1318xx, Shanghai 204xxx). Some brokers book both legs as 证券卖出; they are
# a cash loan, not a stock trade, so they get their own kind and only their interest and fees count as P&L.
REPO_KIND = "REPO"
_REPO_CODE = re.compile(r"^(1318\d{2}|204\d{3})$")
_REPO_NAME = re.compile(r"^[RＲ]-\d{3}$|^GC\d{3}$")


def is_repo(code: str, name: str = "") -> bool:
    return bool(_REPO_CODE.match(code or "") or _REPO_NAME.match((name or "").strip()))



@dataclass
class NormalizedRow:
    trade_date: date
    kind: str
    code: str = ""
    name: str = ""
    qty: float = 0.0
    price: float = 0.0
    amount: float = 0.0
    fees: float = 0.0
    cash_delta: float = 0.0
    trade_time: str = ""
    source: str = ""
    account_label: str = ""
    note: str = ""
    seq: int = 0  # chronological order inside the source file
    extra: dict = field(default_factory=dict)

    def identity(self) -> str:
        """Key used to recognise the same fill across overlapping exports.

        Uses the security name when the code is missing (some margin exports have no code column).
        """
        sec = self.code or f"N:{self.name}"
        if self.kind in TRADE_KINDS or self.kind in SHARE_KINDS or self.kind == REPO_KIND:
            return f"{self.trade_date:%Y%m%d}|{self.kind}|{sec}|{self.qty:g}|{self.price:.3f}"
        return f"{self.trade_date:%Y%m%d}|{self.kind}|{sec}|{round(self.cash_delta, 2):.2f}"


def merge_rows(*sources: list[NormalizedRow]) -> list[NormalizedRow]:
    """Union rows from several sources without double counting.

    Identical fills inside one source are legitimate (e.g. four fills of 100 shares at the same
    price), so for each identity we keep max(count in any single source) rows.
    """
    best: dict[str, list[NormalizedRow]] = {}
    for rows in sources:
        counts = Counter(r.identity() for r in rows)
        by_key: dict[str, list[NormalizedRow]] = {}
        for r in rows:
            by_key.setdefault(r.identity(), []).append(r)
        for key, n in counts.items():
            if key not in best or n > len(best[key]):
                best[key] = by_key[key]
    merged = [r for rows in best.values() for r in rows]
    # Within a day keep the broker's own order (seq); exports without a time column rely on it.
    merged.sort(key=lambda r: (r.trade_date, r.trade_time or "", r.seq))
    return merged


def to_float(v) -> float:
    try:
        s = str(v).strip().replace(",", "")
        return float(s) if s not in ("", "nan", "None", "NULL", "--") else 0.0
    except ValueError:
        return 0.0
