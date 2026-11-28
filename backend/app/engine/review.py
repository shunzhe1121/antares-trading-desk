"""Close-of-day review: tag the day's fills, write the rule-based review, and check AI text for advice.

Pure functions. The review only describes what happened against the user's own rules and asks questions;
it never says what to buy, sell or hold (that would be investment advice, which needs a licence).
"""
from __future__ import annotations

import re
from statistics import mean
from typing import Callable

from .ledger import Campaign, Fill

CHASE = 0.05  # a buy this far above yesterday's close is tagged as bought high
# Habit tags counted per round and priced in tag_stats; each fill tag starts with one of these.
HABIT_TAGS = ("补仓", "高位买入", "没有计划卡")


def fill_tags(f: Fill, prev_close: float | None, planned: bool | None) -> list[str]:
    """Plain tags for one fill: new position / added below cost / added above cost, bought high, no plan
    card; sold at a gain or loss, cleared. `planned` is None when it cannot be known (before the first
    plan card was ever written), and then no plan tag is given either way."""
    tags: list[str] = []
    price = f.price or 0.0
    if f.side == "BUY":
        if f.held_qty_before <= 0:
            tags.append("新开仓")
        elif f.is_add_to_loser:
            tags.append(f"补仓（比成本低 {1 - price / f.avg_cost_before:.0%}）")
        else:
            tags.append("加仓")
        if prev_close and price >= prev_close * (1 + CHASE):
            tags.append(f"高位买入（比昨收高 {price / prev_close - 1:.0%}）")
        if planned is False:
            tags.append("没有计划卡")
    else:
        if f.avg_cost_before and price:
            r = price / f.avg_cost_before - 1
            tags.append(f"卖出盈利 {r:+.1%}" if r >= 0 else f"卖出亏损 {r:+.1%}")
        if f.cleared:
            tags.append("清仓")
    return tags


def tag_fills(fills: list[Fill], prev_close: Callable[[Fill], float | None], planned: Callable[[Fill], bool | None]) -> list[dict]:
    """The fills as records with their tags, in order."""
    return [
        {
            "day": f.day.isoformat(),
            "time": f.time,
            "code": f.code,
            "name": f.name or f.code,
            "side": "买入" if f.side == "BUY" else "卖出",
            "price": f.price or 0.0,
            "qty": f.qty,
            "amount": round((f.price or 0.0) * f.qty, 2),
            "tags": fill_tags(f, prev_close(f), planned(f)),
            "round": f.round_index,
        }
        for f in fills
    ]


def round_tags(tagged: list[dict]) -> dict[int, dict[str, int]]:
    """How many fills in each round carry each habit tag, by round index."""
    out: dict[int, dict[str, int]] = {}
    for f in tagged:
        if f["round"] is None:
            continue
        for key in HABIT_TAGS:
            if any(t.startswith(key) for t in f["tags"]):
                counts = out.setdefault(f["round"], {})
                counts[key] = counts.get(key, 0) + 1
    return out


def tag_stats(rounds: list[Campaign], counts: dict[int, dict[str, int]]) -> list[dict]:
    """For each habit: the closed rounds that had it against the closed rounds that did not. `gap` is how
    much the tagged rounds made beyond what the same number of your other rounds made on average
    (negative = what the habit went with, in money). A comparison of your own rounds, not a cause."""
    closed = [(i, c) for i, c in enumerate(rounds) if c.closed]
    out = []
    for key in HABIT_TAGS:
        hit = [c.realized for i, c in closed if counts.get(i, {}).get(key)]
        rest = [c.realized for i, c in closed if not counts.get(i, {}).get(key)]
        avg, other = (mean(hit) if hit else None), (mean(rest) if rest else None)
        out.append({
            "tag": key,
            "rounds": len(hit),
            "win_rate": round(sum(p > 0 for p in hit) / len(hit), 4) if hit else None,
            "pnl": round(sum(hit), 2),
            "avg": round(avg, 2) if avg is not None else None,
            "other_rounds": len(rest),
            "other_win_rate": round(sum(p > 0 for p in rest) / len(rest), 4) if rest else None,
            "other_avg": round(other, 2) if other is not None else None,
            "gap": round((avg - other) * len(hit), 2) if hit and rest else None,
        })
    return out


def _money(v: float | None) -> str:
    return "—" if v is None else f"{v:+,.0f}"


def _count(fills: list[dict], prefix: str) -> int:
    return sum(any(t.startswith(prefix) for t in f["tags"]) for f in fills)


def questions(facts: dict) -> list[str]:
    """Questions for the user to answer themselves, drawn from the day's tags. No answers implied."""
    fills = facts.get("fills", [])
    qs = []
    for f in fills:
        if any(t.startswith("补仓") for t in f["tags"]):
            qs.append(f"补仓{f['name']}之前，你给它定的止损价是多少？这次补仓在不在原计划里？")
            break
    for f in fills:
        if any(t.startswith("卖出盈利") for t in f["tags"]):
            qs.append(f"卖出{f['name']}的时候，是到了你事先定的位置，还是担心利润回吐？")
            break
    for f in fills:
        if any(t.startswith("卖出亏损") for t in f["tags"]):
            qs.append(f"{f['name']}亏损卖出，是按止损执行的，还是临时决定的？")
            break
    n_noplan = _count(fills, "没有计划卡")
    if n_noplan:
        qs.append(f"今天有 {n_noplan} 笔买入没有计划卡。能用一句话写出当时的买入理由吗？")
    if _count(fills, "高位买入"):
        qs.append("高位买入的那笔，如果当时等到回落再看，你会怎么做？")
    lim = facts.get("loss_limit")
    if lim and facts.get("pnl") is not None and facts["pnl"] < 0 and abs(facts["pnl"]) >= 0.8 * lim:
        qs.append("今天亏损接近或超过日额度。超过之后你又下了几笔单？")
    if not qs:
        qs.append("今天没有成交。持仓里哪一只的持有理由已经变了？" if not fills else "今天的成交里，哪一笔你最想重做？为什么？")
    return qs[:3]


def rule_review(facts: dict) -> str:
    """The review written from the facts alone. Used when no AI model is configured or the AI fails."""
    L = []
    pnl, pct = facts.get("pnl"), facts.get("pnl_pct")
    L.append("### 今天")
    line = f"盈亏 {_money(pnl)}" + (f"（{pct:+.2%}）" if pct is not None else "")
    lim = facts.get("loss_limit")
    if lim and pnl is not None and pnl < 0:
        line += f"，日亏损额度用了 {abs(pnl) / lim:.0%}"
    L.append(line + "。")
    m = facts.get("market") or {}
    bits = []
    if m.get("up") is not None:
        bits.append(f"上涨 {m['up']} 家、下跌 {m['down']} 家")
    if m.get("zt") is not None:
        bits.append(f"涨停 {m['zt']}、跌停 {m['dt']}")
    if m.get("turnover"):
        bits.append(f"两市成交 {m['turnover'] / 1e12:.2f} 万亿" if m["turnover"] >= 1e12 else f"两市成交 {m['turnover'] / 1e8:,.0f} 亿")
    if bits:
        L.append("大盘：" + "，".join(bits) + "。")
    contrib = facts.get("contributions") or []
    if contrib:
        best, worst = contrib[0], contrib[-1]
        parts = []
        if best["pnl"] > 0:
            parts.append(f"贡献最大的是{best['name']} {_money(best['pnl'])}")
        if worst["pnl"] < 0:
            parts.append(f"拖累最大的是{worst['name']} {_money(worst['pnl'])}")
        if parts:
            L.append("，".join(parts) + "。")
    for h in facts.get("held_boards") or []:
        if h.get("board_pct") is not None and h.get("pct") is not None:
            L.append(f"{h['name']} {h['pct']:+.1%}，所在的{h['industry']} {h['board_pct']:+.1%}。")

    fills = facts.get("fills") or []
    L.append("")
    L.append(f"### 今天的成交（{len(fills)} 笔）" if fills else "### 今天的成交")
    if not fills:
        L.append("没有成交。")
    for f in fills:
        when = f"{f['time']} " if f["time"] else ""
        tags = "，".join(f["tags"])
        L.append(f"- {when}{f['side']} {f['name']} {f['qty']:,.0f} 股，{f['price']:.2f} 元" + (f"：{tags}" if tags else ""))

    L.append("")
    L.append("### 对照你的规则")
    if lim:
        if pnl is not None and pnl < 0 and abs(pnl) >= lim:
            L.append(f"- 日亏损超过了上限（{lim:,.0f} 元）。")
        else:
            L.append(f"- 日亏损上限 {lim:,.0f} 元，没有超过。")
    mr = facts.get("maintenance_ratio")
    if mr:
        warn = facts.get("margin_warn")
        L.append(f"- 维持担保比例 {mr:.0%}" + (f"，你的警戒线 {warn:.0%}" + ("，已经低于警戒线。" if mr < warn else "。") if warn else "。"))
    alerts = facts.get("alerts") or []
    L.append(f"- 今天触发了 {len(alerts)} 条提醒：" + "；".join(alerts[:5]) if alerts else "- 今天没有触发提醒。")

    hab = facts.get("habits") or {}
    L.append("")
    L.append("### 习惯")
    n_add, n_noplan, n_chase = _count(fills, "补仓"), _count(fills, "没有计划卡"), _count(fills, "高位买入")
    if fills:
        L.append(f"- 今天：补仓 {n_add} 次，没有计划卡的买入 {n_noplan} 次，高位买入 {n_chase} 次。")
    if hab.get("add_to_loser_rate") is not None:
        L.append(f"- 过去一年的买入里，{hab['add_to_loser_rate']:.0%} 是在成本价下方补仓。")
    if hab.get("disposition") is not None:
        L.append(f"- 处置效应（盈利股卖出比例减亏损股卖出比例）为 {hab['disposition']:+.2f}，大于 0 说明更爱卖赚钱的、拿着亏钱的。")
    for name, h in (facts.get("history") or {}).items():
        if h.get("rounds", 0) >= 2:
            L.append(f"- {name} 你以前做过 {h['rounds']} 轮，赚 {h['wins']} 轮，合计 {_money(h['pnl'])}。")

    L.append("")
    L.append("### 留给你的问题")
    for q in questions(facts):
        L.append(f"- {q}")
    return "\n".join(L)


# Phrases that turn a review into advice. Anything matching sends the AI text back to the rule-based one.
_ADVICE = [
    r"建议[^。；\n]{0,8}?(?:买|卖|加仓|减仓|清仓|建仓|持有|止损|止盈|抄底|离场|入场|关注|观望)",
    r"(?:可以|应该|应当|不妨|最好)(?:考虑)?(?:买入|卖出|加仓|减仓|清仓|建仓|抄底|追涨|继续持有|止盈|止损|离场|入场)",
    r"目标价|止盈位|压力位|支撑位",
    r"(?:明天|后市|下周|接下来|短期|中期)[^。；\n]{0,8}(?:会|将|可能|有望|大概率)[^。；\n]{0,6}(?:上涨|下跌|反弹|回调|走强|走弱|突破)",
    r"看[多空]|上涨空间|下跌空间|仓位(?:控制在|降到|提高到)",
]


def advice_found(text: str) -> list[str]:
    """Snippets of `text` that read as buy / sell / hold advice or price calls."""
    hits = []
    for p in _ADVICE:
        hits += [m.group(0) for m in re.finditer(p, text)]
    return hits


SYSTEM_PROMPT = """你是一个交易复盘助手，帮一位 A 股个人投资者在收盘后回看他自己的这一天。

你只能做两件事：
1. 用给你的事实（JSON）描述今天发生了什么，对照他自己设定的规则和他过往的习惯。
2. 提出 2 到 3 个问题，让他自己思考。

绝对不能做：
- 不给任何买入、卖出、加仓、减仓、持有、止盈、止损的建议，也不暗示该怎么操作。
- 不预测任何股票、板块或大盘的走势，不给目标价、支撑位、压力位。
- 不评价某只股票值不值得买。
- 不编造 JSON 里没有的数字；没有的数据就说没有。

写法：
- 用中文，口吻平实，像一位只讲事实的教练，不夸奖也不说教。
- 按这几个小标题写，用 ### 开头：今天、今天的成交、对照你的规则、习惯、留给你的问题。
- 成交部分逐笔列出，用 - 开头，带上标签（比如补仓、没有计划卡、高位买入）。
- 数字用 JSON 里的值，金额保留到元。
- 全文不超过 500 字。"""
