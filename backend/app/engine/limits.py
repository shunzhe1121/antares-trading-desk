"""A-share daily price limits, worked out from the exchange rules rather than read from a quote site, so
every source gives the same answer: 10% on the main boards, 20% on ChiNext (300/301) and STAR (688/689),
30% on the Beijing exchange, 5% for ST shares on the main boards. Prices are rounded half-up to the tick
(0.01 for shares, 0.001 for funds). New listings' first days have no limit; they are not told apart here."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal


def limit_pct(code: str, name: str = "") -> float:
    if code.startswith(("300", "301", "688", "689")):
        return 0.20
    if code.startswith(("4", "8", "92")):
        return 0.30
    if "ST" in name.upper():
        return 0.05
    return 0.10


def _tick(code: str) -> Decimal:
    return Decimal("0.001") if code.startswith(("1", "5")) else Decimal("0.01")


def limit_down(code: str, name: str, prev_close: float) -> float:
    """The lowest price the share can trade at today."""
    p = Decimal(str(prev_close)) * (1 - Decimal(str(limit_pct(code, name))))
    return float(p.quantize(_tick(code), rounding=ROUND_HALF_UP))


def at_limit_down(code: str, name: str, price: float, prev_close: float) -> bool:
    return bool(prev_close) and price <= limit_down(code, name, prev_close) + 1e-9
