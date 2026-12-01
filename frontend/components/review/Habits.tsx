"use client";

/* The review page's second chapter: your trading habits. It grows to fill the window as you scroll to it
   (the `.chapter` CSS), each gauge draws its reading once when first seen, and the table under the gauges
   puts a money figure on each habit by comparing your own rounds with and without it. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Help } from "@/components/ui";
import type { Leaks } from "@/lib/api";
import { money, pct, plainPct, signed, wan } from "@/lib/format";
import { t } from "@/lib/i18n";
import { HABIT_TAGS, tagLabel } from "@/lib/tags";

type DialProps = {
  title: string;
  value: number | null;
  show: string;
  min: number;
  max: number;
  line: number;
  badAbove: boolean;
  verdict: string;
  hint: string;
};

const isLeak = (d: DialProps) => d.value !== null && (d.badAbove ? d.value > d.line : d.value < d.line);

/**
 * One habit as a dial: the arc is the scale, the tick is your line, the lit arc is where you are.
 * A leak lights the whole dial and puts an inverted "漏洞" tag on it; no colour involved.
 */
function Dial({ d, seen, order }: { d: DialProps; seen: boolean; order: number }) {
  const [open, setOpen] = useState(false);
  const bad = isLeak(d);
  const f = (x: number) => Math.min(1, Math.max(0, (x - d.min) / (d.max - d.min)));
  const R = 64;
  const arc = (a: number, b: number) => {
    const p = (u: number) => {
      const ang = Math.PI * (1 - u);
      return [R * Math.cos(ang), -R * Math.sin(ang)];
    };
    const [x0, y0] = p(a);
    const [x1, y1] = p(b);
    return `M${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1}`;
  };
  const at = d.value === null ? 0 : f(d.value);
  const ta = Math.PI * (1 - f(d.line));
  return (
    <button onClick={() => setOpen(!open)} aria-expanded={open} className="group flex flex-col border-t border-line pt-5 text-left">
      <span className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-[650]">{d.title}</span>
        {bad ? <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-[700] text-black">{t("漏洞")}</span> : <span className="text-[11px] text-ink-3">{t("正常")}</span>}
      </span>
      <span className="relative mt-4 block">
        <svg viewBox="-80 -76 160 84" className="w-full max-w-[240px] overflow-visible" aria-hidden>
          <path d={arc(0, 1)} fill="none" stroke="rgba(242,242,238,.12)" strokeWidth="2" />
          {Array.from({ length: 11 }, (_, i) => {
            const a = Math.PI * (1 - i / 10);
            return <line key={i} x1={(R + 5) * Math.cos(a)} y1={-(R + 5) * Math.sin(a)} x2={(R + (i % 5 ? 8 : 11)) * Math.cos(a)} y2={-(R + (i % 5 ? 8 : 11)) * Math.sin(a)} stroke="rgba(242,242,238,.28)" strokeWidth="1" />;
          })}
          {d.value !== null && (
            <path
              d={arc(0, Math.max(0.002, at))}
              pathLength={1}
              strokeDasharray="1 1"
              strokeDashoffset={seen ? 0 : 1}
              className="sweep"
              fill="none"
              stroke="#F2F2EE"
              strokeWidth={bad ? 3 : 2}
              strokeLinecap="round"
              style={{ filter: bad ? "drop-shadow(0 0 6px #F2F2EE)" : undefined, transitionDelay: `${order * 90}ms` }}
            />
          )}
          <line x1={(R - 9) * Math.cos(ta)} y1={-(R - 9) * Math.sin(ta)} x2={(R + 12) * Math.cos(ta)} y2={-(R + 12) * Math.sin(ta)} stroke="#F2F2EE" strokeWidth="1.5" strokeDasharray="2 2" />
        </svg>
        <span className="readout absolute inset-x-0 bottom-0 max-w-[240px] text-center text-[30px]">{d.show}</span>
      </span>
      <span className="mt-3 text-[13px] leading-5 text-ink-2">{d.verdict}</span>
      {open ? <span className="mt-2 text-[12px] leading-5 text-ink-3">{d.hint}</span> : <span className="mt-2 text-[12px] text-ink-3 opacity-0 transition-opacity group-hover:opacity-100">{t("点开看解释")}</span>}
    </button>
  );
}

function dials(L: Leaks): DialProps[] {
  const o = L.trade_stats.overall;
  return [
    {
      title: t("盈亏比"),
      value: o.payoff_ratio,
      show: o.payoff_ratio?.toFixed(2) ?? "—",
      min: 0,
      max: 3,
      line: 0.8,
      badAbove: false,
      verdict: t("按轮算：胜率 {w}，平均赚 {a}，平均亏 {l}", { w: plainPct(o.win_rate), a: money(o.avg_win), l: money(Math.abs(o.avg_loss)) }),
      hint: t("每轮期望 {e} 元。胜率不变时，平均亏损要压到 {m} 以下才能保本。", { e: signed(o.expectancy), m: money((o.win_rate * o.avg_win) / Math.max(0.01, 1 - o.win_rate)) }),
    },
    {
      title: t("处置效应"),
      value: L.disposition.disposition,
      show: L.disposition.disposition === null ? "—" : L.disposition.disposition.toFixed(2),
      min: -0.5,
      max: 0.5,
      line: 0.1,
      badAbove: true,
      verdict: t("赚钱时卖出比例 {g}，亏钱时 {l}", { g: plainPct(L.disposition.pgr), l: plainPct(L.disposition.plr) }),
      hint: t("行为金融的经典指标（Odean 1998）。大于 0 说明你卖赚钱的比卖亏钱的更积极，也就是“小赚就走、亏了拿着”。"),
    },
    {
      title: t("补仓率"),
      value: L.add_to_loser.rate_of_all_buys,
      show: plainPct(L.add_to_loser.rate_of_all_buys),
      min: 0,
      max: 0.6,
      line: 0.15,
      badAbove: true,
      verdict: t("{b} 次买入里有 {a} 次是在成本价以下加仓", { b: L.add_to_loser.buys, a: L.add_to_loser.adds_below_cost }),
      hint: L.add_to_loser.recent.slice(-3).map((r) => t("{day} {code} 买 {p}，成本 {c}", { day: r.day, code: r.code, p: r.price, c: r.avg_cost })).join(t("；")) || t("最近没有补仓"),
    },
    {
      title: t("上头指数"),
      value: L.tilt.ratio,
      show: L.tilt.ratio?.toFixed(2) ?? "—",
      min: 0,
      max: 3,
      line: 1.3,
      badAbove: true,
      verdict: t("亏损日次日平均买入 {l}，盈利日次日 {w}", { l: wan(L.tilt.avg_buy_after_loss), w: wan(L.tilt.avg_buy_after_win) }),
      hint: t("大于 1 说明亏钱之后反而买得更多，是情绪化加码的信号。"),
    },
    {
      title: t("回撤后入金"),
      value: L.deposits_after_drawdown.count,
      show: t("{n} 次", { n: L.deposits_after_drawdown.count }),
      min: 0,
      max: 10,
      line: 0,
      badAbove: true,
      verdict: t("冷静期或只减不加期间还在转钱进来"),
      hint:
        L.deposits_after_drawdown.items
          .slice(-4)
          .map((x) => t("{day} 回撤 {p}% 时转入 {v}", { day: x.day, p: Math.abs(x.drawdown * 100).toFixed(1), v: wan(x.amount) }))
          .join(t("；")) || t("没有发生"),
    },
    {
      title: t("卖飞"),
      value: L.sold_too_early.share_rose_more_than_5pct,
      show: plainPct(L.sold_too_early.share_rose_more_than_5pct),
      min: 0,
      max: 1,
      line: 0.35,
      badAbove: true,
      verdict: t("卖出后 {n} 个交易日又涨 5% 以上的卖单占比；中位涨跌 {m}", { n: L.sold_too_early.horizon_days, m: pct(L.sold_too_early.median_move_after_sell) }),
      hint: t("用来区分“及时止盈”和“卖早了”。占比长期偏高，说明卖点偏早。"),
    },
  ];
}

const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

/** What each habit went with, in money: your closed rounds that had it against the ones that did not. */
function HabitCosts({ rows }: { rows: Leaks["habit_tags"] }) {
  return (
    <div className="mt-16">
      <h3 className="flex items-center gap-1.5 text-[15px] font-[650]">
        {t("每种习惯值多少钱")}
        <Help>{t("差额 =（带这个习惯的轮平均盈亏 − 其他轮平均盈亏）× 轮数，也就是这些轮按你其他轮的平均水平算会差多少。只是你自己交易之间的对比，不说明因果。")}</Help>
      </h3>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] text-[14px] tabular-nums">
          <thead className="text-[12px] text-ink-3">
            <tr>
              <th className="pb-3 text-left font-[500]">{t("习惯")}</th>
              <th className="pb-3 text-right font-[500]">{t("轮数")}</th>
              <th className="pb-3 text-right font-[500]">{t("胜率")}</th>
              <th className="pb-3 text-right font-[500]">{t("平均每轮")}</th>
              <th className="pb-3 text-right font-[500]">{t("其他轮平均")}</th>
              <th className="pb-3 text-right font-[500]">{t("差额")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.tag} className="border-t border-line">
                <td className="py-3">
                  {r.rounds ? (
                    <Link href={`/archive?tag=${encodeURIComponent(r.tag)}`} className="font-[650] underline decoration-line-2 underline-offset-4 hover:decoration-ink">
                      {tagLabel(r.tag)}
                    </Link>
                  ) : (
                    <span className="font-[650]">{tagLabel(r.tag)}</span>
                  )}
                </td>
                {r.rounds ? (
                  <>
                    <td className="text-right text-ink-2">{r.rounds}</td>
                    <td className="text-right text-ink-2">{plainPct(r.win_rate)}</td>
                    <td className="text-right" style={{ color: tint(r.avg) }}>{r.avg === null ? "—" : signed(r.avg)}</td>
                    <td className="text-right text-ink-2">{r.other_avg === null ? "—" : signed(r.other_avg)}</td>
                    <td className="text-right font-[700]" style={{ color: tint(r.gap) }}>{r.gap === null ? "—" : wan(r.gap)}</td>
                  </>
                ) : (
                  <td colSpan={5} className="text-right text-[12px] text-ink-3">
                    {r.tag === HABIT_TAGS[2] ? t("从写第一张计划卡那天起统计") : t("还没有出现过")}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Habits({ L }: { L: Leaks }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const list = dials(L);
  const leaks = list.filter(isLeak).length;
  return (
    <section className="chapter relative mt-24 border-y border-[#F2F2EE]/12 bg-[radial-gradient(120%_70%_at_50%_0%,#191919_0%,#0b0b0b_50%,#050505_100%)] shadow-[0_0_0_1px_rgba(242,242,238,.1)]">
      <div className="mx-auto flex min-h-svh max-w-[1240px] flex-col justify-center px-5 py-16 md:px-10 md:py-20">
        <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
          <h2 className="text-[40px] font-[760] leading-none tracking-[-0.03em] md:text-[56px]" style={{ fontStretch: "112%" }}>
            {t("交易习惯")}
          </h2>
          <p className={leaks ? "lit text-[15px] font-[650]" : "text-[15px] text-ink-2"}>{t("{n} / {m} 项是漏洞", { n: leaks, m: list.length })}</p>
        </header>
        <div ref={ref} className="mt-12 grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((d, i) => (
            <Dial key={d.title} d={d} seen={seen} order={i} />
          ))}
        </div>
        <HabitCosts rows={L.habit_tags} />
      </div>
    </section>
  );
}
