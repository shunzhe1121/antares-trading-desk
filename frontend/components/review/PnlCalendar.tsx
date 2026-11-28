"use client";

/* The P&L calendar: one month of daily P&L (deposits and withdrawals are not P&L), the day's money as a
   wash of the gain/loss colour, a dot on days you traded and a ring on days with a written review.
   Picking a day opens its close review below. */
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { RiverPt } from "@/components/TimeRiver";
import { useApi } from "@/lib/api";
import { signed } from "@/lib/format";
import { dateText, t } from "@/lib/i18n";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthOf = (day: string) => day.slice(0, 7);
const shiftMonth = (m: string, by: number) => {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1);
  return iso(d).slice(0, 7);
};

/** Monday-first weeks covering the month; null pads the days outside it. */
function weeks(month: string): (string | null)[][] {
  const first = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const days: (string | null)[] = Array(lead).fill(null);
  for (const d = new Date(first); d.getMonth() === first.getMonth(); d.setDate(d.getDate() + 1)) days.push(iso(d));
  while (days.length % 7) days.push(null);
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

const wash = (v: number, max: number) => {
  const k = Math.round(8 + 34 * Math.min(1, Math.abs(v) / max));
  return `color-mix(in srgb, var(${v > 0 ? "--up" : "--down"}) ${k}%, transparent)`;
};

export default function PnlCalendar({ selected, reviewed, onPick }: { selected: string | null; reviewed: string[]; onPick: (day: string) => void }) {
  const { data } = useApi<{ series: RiverPt[] }>("/api/equity?days=0");
  const series = data?.series;
  const byDay = useMemo(() => new Map((series ?? []).map((p) => [p.day, p])), [series]);
  const lastDay = series?.at(-1)?.day ?? null;
  const [month, setMonth] = useState<string | null>(null);
  // Follow the picked day (or the latest day) until the user pages through months.
  const anchor = selected ?? lastDay;
  useEffect(() => {
    if (anchor) setMonth(monthOf(anchor));
  }, [anchor]);
  const reviewedSet = useMemo(() => new Set(reviewed), [reviewed]);

  if (!series) return <div className="h-[380px] animate-pulse rounded-[12px] bg-surface" />;
  if (!series.length || !month) return <p className="text-[13px] text-ink-3">{t("还没有足够的历史数据")}</p>;

  const firstMonth = monthOf(series[0].day);
  const lastMonth = monthOf(series[series.length - 1].day);
  const inMonth = series.filter((p) => monthOf(p.day) === month);
  const total = inMonth.reduce((a, p) => a + (p.pnl ?? 0), 0);
  const up = inMonth.filter((p) => (p.pnl ?? 0) > 0).length;
  const down = inMonth.filter((p) => (p.pnl ?? 0) < 0).length;
  const max = Math.max(1, ...inMonth.map((p) => Math.abs(p.pnl ?? 0)));
  const head = dateText(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1), { year: "numeric", month: "long" });
  const weekdays = Array.from({ length: 7 }, (_, i) => dateText(new Date(2024, 0, 1 + i), { weekday: "short" })); // 2024-01-01 was a Monday

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-3">
        <div className="flex items-center gap-1">
          <button aria-label={t("上个月")} disabled={month <= firstMonth} onClick={() => setMonth(shiftMonth(month, -1))} className="rounded-full p-1.5 text-ink-2 transition-colors hover:text-ink disabled:opacity-25">
            <ChevronLeft className="size-4" />
          </button>
          <span className="min-w-[96px] text-center text-[15px] font-[650] tabular-nums">{head}</span>
          <button aria-label={t("下个月")} disabled={month >= lastMonth} onClick={() => setMonth(shiftMonth(month, 1))} className="rounded-full p-1.5 text-ink-2 transition-colors hover:text-ink disabled:opacity-25">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <span className="readout text-[22px]" style={{ color: total ? `var(${total > 0 ? "--up" : "--down"})` : undefined }}>
          {signed(total)}
        </span>
        <span className="text-[12px] tabular-nums text-ink-3">{t("赚 {u} 天，亏 {d} 天", { u: up, d: down })}</span>
      </div>

      <div className="grid grid-cols-7 gap-[3px] text-[11px] text-ink-3">
        {weekdays.map((w) => (
          <span key={w} className="pb-1.5 pl-2">
            {w}
          </span>
        ))}
      </div>
      <div className="grid gap-[3px]">
        {weeks(month).map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 gap-[3px]">
            {week.map((d, i) => {
              if (!d) return <span key={i} />;
              const p = byDay.get(d);
              const v = p?.pnl ?? null;
              const traded = !!(p?.buy || p?.sell);
              const on = d === selected;
              return (
                <button
                  key={d}
                  disabled={!p}
                  onClick={() => onPick(d)}
                  aria-pressed={on}
                  aria-label={p ? `${d} ${v === null ? "—" : signed(v)}` : d}
                  className={clsx(
                    "relative flex h-[60px] flex-col justify-between rounded-[6px] px-2 py-1.5 text-left transition-shadow md:h-[68px]",
                    p ? "bg-[#F2F2EE]/[.04] hover:shadow-[inset_0_0_0_1px_rgba(242,242,238,.5)]" : "cursor-default",
                    on && "shadow-[inset_0_0_0_1.5px_#F2F2EE,0_0_16px_rgba(242,242,238,.25)]",
                  )}
                  style={v ? { background: wash(v, max) } : undefined}
                >
                  <span className="flex items-center gap-1.5">
                    <span className={clsx("text-[11px] tabular-nums", p ? "text-ink-2" : "text-ink-3/50")}>{Number(d.slice(8))}</span>
                    {traded && <span className="size-[4px] rounded-full bg-ink" />}
                    {reviewedSet.has(d) && <span className="ml-auto size-[7px] rounded-full border border-ink/70" />}
                  </span>
                  {v !== null && v !== 0 && <span className="truncate text-[12px] font-[650] tabular-nums text-ink md:text-[13px]">{signed(v)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="mt-3 flex gap-5 text-[11px] text-ink-3">
        <span className="flex items-center gap-1.5">
          <span className="size-[4px] rounded-full bg-ink" /> {t("有成交")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-[7px] rounded-full border border-ink/70" /> {t("有复盘")}
        </span>
      </p>
    </div>
  );
}
