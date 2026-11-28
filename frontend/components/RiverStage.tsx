"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Empty } from "@/components/ui";
import { useApi } from "@/lib/api";
import { RIVER_STYLES, type RiverPt, type RiverStyle } from "@/components/TimeRiver";
import { msg, numLocale, t } from "@/lib/i18n";

const TimeRiver = dynamic(() => import("@/components/TimeRiver"), { ssr: false });

const RANGES = [
  { value: "30", label: msg("1月") },
  { value: "91", label: msg("3月") },
  { value: "182", label: msg("半年") },
  { value: "365", label: msg("1年") },
  { value: "0", label: msg("全部") },
] as const;
type Range = (typeof RANGES)[number]["value"];

function useStored<T extends string>(key: string, initial: T, allowed: readonly T[]) {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    try {
      const s = localStorage.getItem(key) as T | null;
      if (s && allowed.includes(s)) setV(s);
    } catch {}
  }, [key, allowed]);
  const set = (x: T) => {
    setV(x);
    try {
      localStorage.setItem(key, x);
    } catch {}
  };
  return [v, set] as const;
}

const STYLE_VALUES = RIVER_STYLES.map((x) => x.value);
const RANGE_VALUES = RANGES.map((x) => x.value);

/** Labels are translation keys (`msg()` constants). */
function Pills<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-full border border-line-2 bg-black/40 p-[3px] text-[13px] backdrop-blur">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-full px-3.5 py-1.5 font-[600] transition-colors ${value === o.value ? "bg-ink text-black" : "text-ink-2 hover:text-ink"}`}
        >
          {t(o.label)}
        </button>
      ))}
    </div>
  );
}

/** The review page's one big moment: cumulative P&L as a golden timeline, running total pinned top-left.
 *  The span and the drawing style can be switched in place; both are remembered on this browser. */
export default function RiverStage() {
  const [style, setStyle] = useStored<RiverStyle>("antares.river", "confluence", STYLE_VALUES);
  const [range, setRange] = useStored<Range>("antares.river.range", "365", RANGE_VALUES);
  const { data, isLoading } = useApi<{ series: RiverPt[] }>(`/api/equity?days=${range}`, 0, true);
  const series = data?.series;
  const last = series?.[series.length - 1];
  const first = series?.[0];
  const color = !last || !last.cum_pnl ? undefined : last.cum_pnl > 0 ? "var(--up)" : "var(--down)";

  return (
    <div>
      {/* the headline: the running total, set large above the card */}
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6 px-5 md:px-10">
        <div>
          <h2 className="text-[15px] font-[650]">
            {t("盈亏长河")}
            {first && last && <span className="ml-3 text-[12px] font-[400] tabular-nums text-ink-3">{`${first.day.replaceAll("-", ".")} – ${last.day.replaceAll("-", ".")}`}</span>}
          </h2>
          <p className="readout mt-3 min-h-[1em] text-[64px] leading-none md:text-[104px]" style={{ color }}>
            {last ? `${last.cum_pnl >= 0 ? "+" : "−"}${Math.abs(Math.round(last.cum_pnl)).toLocaleString(numLocale())}` : ""}
          </p>
        </div>
        <Pills label={t("时间范围")} value={range} options={RANGES} onChange={setRange} />
      </div>

      <section className="relative mt-10 overflow-hidden border-y border-[#F2F2EE]/12 bg-[radial-gradient(80%_70%_at_65%_95%,#16110a_0%,#060504_58%,#030303_100%)] shadow-[0_0_0_1px_rgba(242,242,238,.12)] md:mt-14">
        <div className={`h-[520px] transition-opacity duration-300 md:h-[680px] ${isLoading ? "opacity-60" : ""}`}>
          {series && series.length > 1 ? (
            <TimeRiver series={series} style={style} />
          ) : (
            <div className="grid h-full place-items-center px-6">{data ? <Empty>{t("还没有足够的历史数据")}</Empty> : null}</div>
          )}
        </div>
        <div className="absolute bottom-5 right-5 md:bottom-8 md:right-10">
          <Pills label={t("长河画法")} value={style} options={RIVER_STYLES} onChange={setStyle} />
        </div>
      </section>
    </div>
  );
}
