"use client";

import Link from "next/link";
import { useState } from "react";
import VersusLines from "@/components/review/VersusLines";
import RiverStage from "@/components/RiverStage";
import CloseReview from "@/components/review/CloseReview";
import Habits from "@/components/review/Habits";
import type { RiverPt } from "@/components/TimeRiver";
import PnlCalendar from "@/components/review/PnlCalendar";
import { ErrorNote, Page, Plate, Readout, Segmented } from "@/components/ui";
import { useApi, type Leaks, type ReviewIndex, type Versus } from "@/lib/api";
import { pct, plainPct, signed, wan } from "@/lib/format";
import { msg, t } from "@/lib/i18n";

/** Holding-period buckets as engine/leaks.HOLD_BUCKETS labels them. */
const HOLD_BUCKETS: Record<string, string> = { "≤5天": msg("≤5天"), "6–15天": msg("6–15天"), "16–40天": msg("16–40天"), ">40天": msg(">40天") }; // i18n-ignore

const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

export default function Review() {
  const [period, setPeriod] = useState<"week" | "month" | "year" | "all">("month");
  const versus = useApi<Versus>(`/api/versus?period=${period}`, 0, true);
  const leaks = useApi<Leaks>("/api/leaks?days=730");
  const err = versus.error || leaks.error;
  const L = leaks.data;
  const vs = versus.data;
  // The day shown by the calendar and the close review: the one picked, else the latest trading day.
  const reviews = useApi<ReviewIndex>("/api/reviews").data;
  const latest = useApi<{ series: RiverPt[] }>("/api/equity?days=0").data?.series.at(-1)?.day ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? latest;
  const last = (xs?: number[]) => (xs?.length ? xs[xs.length - 1] : 0);

  return (
    <>
      <div className="px-5 pt-[max(env(safe-area-inset-top),20px)] md:px-10 md:pt-10">
        <h1 className="text-[44px] font-[760] leading-none tracking-[-0.03em] md:text-[56px]" style={{ fontStretch: "112%" }}>
          {t("复盘")}
        </h1>
      </div>
      <div className="mt-10">
        <RiverStage />
      </div>

      <div className="mx-auto w-full max-w-[1240px] px-5 pt-12 md:px-10 md:pt-14">
        {err && <ErrorNote error={err} />}
        <div className="flex flex-col gap-16">
          <Plate label={t("盈亏日历")}>
            <PnlCalendar selected={day} reviewed={reviews?.items.map((i) => i.day) ?? []} onPick={setPicked} />
          </Plate>

          <Plate label={t("收盘复盘")}>
            <CloseReview day={day} onDay={setPicked} />
          </Plate>

          <Plate
            label={t("对比沪深300")}
            help={t("沪深300 这条线：每天把你前一天收盘的持仓市值放在沪深300ETF 上算出的盈亏。出入金不算盈亏，杠杆两边都算。")}
            aside={
              <Segmented
                value={period}
                onChange={setPeriod}
                options={[
                  { value: "week", label: t("本周") },
                  { value: "month", label: t("本月") },
                  { value: "year", label: t("今年") },
                  { value: "all", label: t("全部") },
                ]}
              />
            }
          >
            {vs?.days.length ? (
              <div className="grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)]">
                <div className="grid grid-cols-2 content-start gap-x-6 gap-y-7 lg:grid-cols-1">
                  <Readout label={vs.excess >= 0 ? t("跑赢沪深300") : t("跑输沪深300")} value={signed(vs.excess)} tone={vs.excess} size={40} />
                  <Readout label={t("你的盈亏")} value={signed(last(vs.actual))} tone={last(vs.actual)} size={22} />
                  <Readout label={t("同样仓位放沪深300")} value={signed(last(vs.benchmark))} tone={last(vs.benchmark)} size={22} sub={t("平均仓位 {v}", { v: wan(vs.avg_mv) })} />
                </div>
                <div className="min-w-0 pr-2">
                  <VersusLines data={vs} height={280} />
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-ink-3">{t("这个区间还没有数据")}</p>
            )}
          </Plate>
        </div>
      </div>

      {L && <Habits L={L} />}

      <Page className="pt-16 md:pt-20">
        <div className="flex flex-col gap-16">
          {L && (
            <div className="grid gap-16 lg:grid-cols-2 lg:gap-12">
              <Plate label={t("按持有天数")}>
                <table className="w-full text-[14px] tabular-nums">
                  <thead className="text-[12px] text-ink-3">
                    <tr>
                      <th className="pb-3 text-left font-[500]">{t("持有")}</th>
                      <th className="pb-3 text-right font-[500]">{t("轮数")}</th>
                      <th className="pb-3 text-right font-[500]">{t("胜率")}</th>
                      <th className="pb-3 text-right font-[500]">{t("合计")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {L.trade_stats.by_hold_days.map((b) => (
                      <tr key={b.bucket} className="border-t border-line">
                        <td className="py-3">{t(HOLD_BUCKETS[b.bucket] ?? b.bucket)}</td>
                        <td className="text-right text-ink-2">{b.count}</td>
                        <td className="text-right text-ink-2">{plainPct(b.win_rate)}</td>
                        <td className="text-right font-[650]" style={{ color: tint(b.total_pnl) }}>{wan(b.total_pnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Plate>
              <Plate
                label={t("亏得最多的 5 轮")}
                aside={
                  <Link href="/archive" className="text-[12px] font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
                    {t("全部交易")}
                  </Link>
                }
              >
                <ul>
                  {L.trade_stats.worst.map((w) => (
                    <li key={w.code + w.closed} className="border-t border-line first:border-0">
                      <Link href={`/archive?code=${encodeURIComponent(w.code)}&on=${w.closed}`} className="flex items-baseline justify-between gap-4 py-3 transition-colors hover:bg-surface">
                      <span className="min-w-0">
                        <span className="block truncate font-[650]">{w.name}</span>
                        <span className="block text-[12px] tabular-nums text-ink-3">{t("{d} 清仓", { d: w.closed })}</span>
                      </span>
                      <span className="text-right tabular-nums" style={{ color: tint(w.pnl) }}>
                        <span className="block font-[700]">{wan(w.pnl)}</span>
                        <span className="block text-[12px] opacity-80">{pct(w.ret)}</span>
                      </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Plate>
            </div>
          )}
        </div>
      </Page>
    </>
  );
}
