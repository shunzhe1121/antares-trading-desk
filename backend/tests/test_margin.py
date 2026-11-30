from datetime import date

from app.engine.margin import interest_paid, ratios, roll_forward


def ev(day, kind, amount=0.0, cash_delta=0.0, fees=0.0):
    return {"trade_date": day, "kind": kind, "code": "600519", "name": "贵州茅台", "qty": 1, "price": amount,
            "amount": amount, "fees": fees, "cash_delta": cash_delta}


D0, D1, D2 = date(2026, 3, 2), date(2026, 3, 3), date(2026, 3, 4)


def test_net_buying_borrows_and_net_selling_keeps_cash():
    events = [
        ev(D1, "BUY", 50_000), ev(D1, "SELL", 20_000),  # net 30k bought: on margin
        ev(D2, "SELL", 12_000), ev(D2, "BUY", 2_000),  # net 10k sold: stays as cash
    ]
    cash, debt = roll_forward(5_000, 100_000, events, D0, D2)
    assert (round(cash), round(debt)) == (15_000, 130_000)


def test_events_on_or_before_the_anchor_are_already_in_it():
    cash, debt = roll_forward(0, 100_000, [ev(D0, "BUY", 50_000)], D0, D2)
    assert (cash, debt) == (0, 100_000)


def test_repayment_and_overspending():
    events = [ev(D1, "MARGIN_REPAY", cash_delta=-4_000), ev(D2, "WITHDRAW", cash_delta=-3_000)]
    events[1]["kind"] = "WITHDRAW"
    cash, debt = roll_forward(5_000, 10_000, events, D0, D2)
    # 5k cash: 4k repays debt, the 3k withdrawal overdraws by 2k, which the broker lends
    assert (round(cash), round(debt)) == (0, 8_000)


def test_ratios_match_the_broker_formula():
    r = ratios(900_000, 46_000, 385_000)
    assert r["total_asset"] == 946_000
    assert r["net_asset"] == 561_000
    assert r["maintenance_ratio"] == round(946_000 / 385_000, 3)
    assert r["leverage"] == round(946_000 / 561_000, 3)
    assert ratios(10_000, 0, 0)["maintenance_ratio"] is None


def test_interest_paid_counts_only_payments():
    events = [ev(D1, "INTEREST", cash_delta=-812.5), ev(D2, "INTEREST", cash_delta=3.2), ev(D2, "BUY", 100)]
    assert interest_paid(events) == 812.5
