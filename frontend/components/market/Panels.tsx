"use client";

/* The market page's plates other than the spectrum: mood over the last weeks, the limit-up streak ladder,
   the sector heat field, the rotation matrix and the concept board ends. */
import clsx from "clsx";
import { useMemo, useState } from "react";
import { Segmented } from "@/components/ui";
import type { Board, MarketBoards, MarketHistory, MarketMood, MoodDay } from "@/lib/api";
import { flow, pct, plainPct, yi } from "@/lib/format";
import { t } from "@/lib/i18n";

const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

/** A cell or tile wash: the money colour, stronger the bigger the move (full strength at `full`). */
export function wash(v: number | null | undefined, full: number) {
  if (v === null || v === undefined || v === 0) return "transparent";
  const k = Math.min(1, Math.abs(v) / full);
  return `color-mix(in srgb, ${v > 0 ? "var(--up)" : "var(--down)"} ${Math.round(8 + 52 * k)}%, transparent)`;
}

/* ---------------------------------------------------------------- mood over time */

function Mini({ label, days, get, show, now }: { label: string; days: MoodDay[]; get: (d: MoodDay) => number | null; show: (v: number) => string; now?: number | null }) {
  const vals = days.map(get);
  const max = Math.max(1e-9, ...vals.map((v) => v ?? 0));
  const today = now ?? vals[vals.length - 1] ?? null;
  const known = vals.filter((v) => v !== null).length;
  return (
    <div className="border-t border-line pt-4">
      <p className="text-[12px] text-ink-2">{label}</p>
      <p className="readout mt-1.5 text-[26px]">{today === null ? "—" : show(today)}</p>
      <div className="mt-3 flex h-[44px] items-end gap-[2px]">
        {vals.map((v, i) => (
          <span
            key={days[i].day}
            title={`${days[i].day}: ${v === null ? t("没有记录") : show(v)}`}
            className={clsx("min-w-0 flex-1 rounded-t-[1px]", i === vals.length - 1 ? "bg-ink shadow-[0_0_8px_rgba(242,242,238,.6)]" : "bg-ink/35")}
            style={{ height: v === null ? 2 : `${Math.max(4, (v / max) * 100)}%`, opacity: v === null ? 0.25 : 1 }}
          />
        ))}
      </div>
      <p className="mt-1.5 text-[10px] tabular-nums text-ink-3">
        {known > 1 ? t("近 {n} 天", { n: known }) : t("今天")}
      </p>
    </div>
  );
}

/** The saved days hold closed sessions only; while a day is still trading its live figures stand in as the
 *  last bar, so the bar and the big number above it are the same reading. */
function withToday(saved: MoodDay[], mood?: MarketMood): MoodDay[] {
  if (!mood || (saved.length && saved[saved.length - 1].day >= mood.day)) return saved;
  const L = mood.limits;
  const ours = mood.data_day === mood.day; // before the open the index figures are still the last session's
  if (!L && !ours) return saved;
  const today: MoodDay = {
    day: mood.day,
    up: ours ? mood.breadth?.up ?? null : null,
    down: ours ? mood.breadth?.down ?? null : null,
    flat: ours ? mood.breadth?.flat ?? null : null,
    turnover: ours ? mood.turnover : null,
    zt: L?.zt ?? null,
    dt: L?.dt ?? null,
    zb: L?.zb ?? null,
    max_streak: L?.max_streak ?? null,
    seal_rate: L?.seal_rate ?? null,
  };
  return [...saved, today].slice(-Math.max(saved.length, 1));
}

export function MoodTrend({ history, mood }: { history: MarketHistory; mood?: MarketMood }) {
  const days = withToday(history.mood, mood);
  if (!days.length) return <p className="text-[13px] text-ink-3">{t("还没有记录")}</p>;
  const L = mood?.limits;
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-6 md:grid-cols-3 xl:grid-cols-6">
      <Mini label={t("涨停")} days={days} get={(d) => d.zt} show={(v) => String(v)} now={L?.zt} />
      <Mini label={t("跌停")} days={days} get={(d) => d.dt} show={(v) => String(v)} now={L?.dt} />
      <Mini label={t("封板率")} days={days} get={(d) => d.seal_rate} show={(v) => plainPct(v)} now={L?.seal_rate} />
      <Mini label={t("最高连板")} days={days} get={(d) => d.max_streak} show={(v) => t("{n} 板", { n: v })} now={L?.max_streak} />
      <Mini label={t("上涨家数")} days={days} get={(d) => d.up} show={(v) => String(v)} now={mood?.breadth?.up} />
      <Mini label={t("两市成交")} days={days} get={(d) => d.turnover} show={(v) => yi(v)} now={mood?.turnover} />
    </div>
  );
}

/* ---------------------------------------------------------------- limit-up ladder */

export function Ladder({ limits, held }: { limits: NonNullable<MarketMood["limits"]>; held: Set<string> }) {
  return (
    <div>
      <div className="flex gap-6 overflow-x-auto pb-2">
        {limits.ladder.map((step) => (
          <div key={step.streak} className="w-[150px] shrink-0">
            <p className="flex items-baseline gap-2 border-b border-line pb-2">
              <span className="readout text-[24px]">{step.streak}</span>
              <span className="text-[12px] text-ink-2">{t("板 · {n} 只", { n: step.count })}</span>
            </p>
            <ul className="mt-2 space-y-1.5 text-[12px]">
              {step.stocks.map((s) => (
                <li key={s.code} className="flex items-baseline justify-between gap-2">
                  <span className={clsx("truncate", held.has(s.code) ? "rounded-full bg-ink px-1.5 font-[700] text-black" : "text-ink")}>{s.name}</span>
                  <span className="shrink-0 text-[10px] text-ink-3">{s.industry}</span>
                </li>
              ))}
              {step.count > step.stocks.length && <li className="text-[11px] text-ink-3">{t("还有 {n} 只", { n: step.count - step.stocks.length })}</li>}
            </ul>
          </div>
        ))}
      </div>
      {limits.hot_industries.length > 0 && (
        <p className="mt-5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px]">
          <span className="text-ink-3">{t("涨停扎堆")}</span>
          {limits.hot_industries.map((h) => (
            <span key={h.name}>
              {h.name} <span className="tabular-nums text-ink-2">{h.count}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- sector heat field */

/** Every industry board as a tile washed by today's change; boards holding your shares are outlined. The level
 *  (first / second) is chosen by the board section around it (Boards). */
export function HeatField({ boards, level }: { boards: MarketBoards; level: "l1" | "l2" }) {
  const heldBoards = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const h of boards.holdings) if (h.industry) m.set(h.industry, [...(m.get(h.industry) ?? []), h.name]);
    return m;
  }, [boards]);
  const only = boards.l1.length === 0; // the Sina stand-in has one industry list, no first level
  const shown = only ? "l2" : level;
  const list = [...(shown === "l2" ? boards.l2 : boards.l1)].sort((a, b) => b.pct - a.pct);
  const full = Math.max(0.02, ...list.map((b) => Math.abs(b.pct))) * 0.8;
  return (
    <div>
      {only && <p className="mb-4 text-[12px] text-ink-3">{t("{source}行业 {n}", { source: boards.source ? t(boards.source) : "", n: boards.l2.length })}</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-[3px]">
        {list.map((b) => {
          const mine = shown === "l2" ? heldBoards.get(b.name) : undefined;
          return (
            <div
              key={b.code}
              title={`${b.name} ${pct(b.pct, 2)}${b.inflow != null ? ` · ${t("主力净流入")} ${flow(b.inflow)}` : ""}${b.leader ? t("，领涨 {name} {v}", { name: b.leader, v: pct(b.leader_pct, 1) }) : ""}${mine ? `\n${t("你的持仓：{names}", { names: mine.join(t("、")) })}` : ""}`}
              className={clsx("relative min-h-[54px] rounded-[4px] px-2 py-1.5", mine && "outline outline-[1.5px] outline-offset-[-1.5px] outline-ink shadow-[0_0_16px_rgba(242,242,238,.35)]")}
              style={{ background: wash(b.pct, full) }}
            >
              <p className={clsx("truncate text-[12px]", mine ? "font-[750] text-ink" : "text-ink/90")}>{b.name}</p>
              <p className="text-[12px] font-[650] tabular-nums text-ink">{pct(b.pct, 2)}</p>
              {mine && <span className="absolute right-1.5 top-1.5 size-[5px] rounded-full bg-ink" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- rotation matrix */

export function Rotation({ rotation }: { rotation: MarketHistory["rotation"] }) {
  if (rotation.days.length < 2) return <p className="text-[13px] text-ink-3">{t("板块历史下载中")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-[11px] tabular-nums">
        <thead>
          <tr className="text-ink-3">
            <th className="w-[96px] pb-1 text-left font-[500]">{t("一级行业")}</th>
            {rotation.days.map((d) => (
              <th key={d} className="pb-1 font-[500]">
                {d.slice(5).replace("-", "/")}
              </th>
            ))}
            <th className="pb-1 pl-2 text-right font-[500]">{t("近 5 日")}</th>
          </tr>
        </thead>
        <tbody>
          {rotation.boards.map((b) => (
            <tr key={b.name}>
              <td className="truncate pr-2 text-[12px] text-ink">{b.name}</td>
              {b.pcts.map((v, i) => (
                <td key={i} className="h-[24px] rounded-[3px] text-center text-ink/90" style={{ background: wash(v, 0.04) }}>
                  {v === null ? "" : (v * 100).toFixed(1)}
                </td>
              ))}
              <td className="pl-2 text-right font-[650]" style={{ color: tint(b.recent) }}>
                {pct(b.recent, 1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- concept ends */

export function ConceptEnds({ up, down }: { up: Board[]; down: Board[] }) {
  const col = (title: string, list: Board[]) => (
    <div>
      <p className="mb-2 text-[12px] text-ink-3">{title}</p>
      <ul>
        {list.map((b) => (
          <li key={b.code} className="flex items-baseline gap-3 border-t border-line py-2 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{b.name}</span>
            {b.leader && (
              <span className="hidden truncate text-[11px] text-ink-3 sm:inline">
                {b.leader} {pct(b.leader_pct, 1)}
              </span>
            )}
            <span className="w-[64px] text-right font-[650] tabular-nums" style={{ color: tint(b.pct) }}>
              {pct(b.pct, 2)}
            </span>
          </li>
        ))}
        {!list.length && <li className="text-[12px] text-ink-3">{t("暂时取不到")}</li>}
      </ul>
    </div>
  );
  return (
    <div className="grid gap-8 md:grid-cols-2">
      {col(t("涨得最多"), up)}
      {col(t("跌得最多"), down)}
    </div>
  );
}
