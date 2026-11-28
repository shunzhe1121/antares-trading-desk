"use client";

/* The market in one line under the home header: the main indices, turnover, how many shares are up vs
   down, and the limit-up board. Everything links through to the market page. */
import Link from "next/link";
import { useApi, type MarketMood } from "@/lib/api";
import { pct, plainPct, yi } from "@/lib/format";
import { t } from "@/lib/i18n";
import { indexName } from "./indexNames";

const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

export function BreadthBar({ up, down, flat, className = "" }: { up: number; down: number; flat: number; className?: string }) {
  const all = up + down + flat || 1;
  return (
    <span className={`flex h-[6px] overflow-hidden rounded-full bg-line ${className}`} aria-label={t("上涨 {up}，平 {flat}，下跌 {down}", { up, flat, down })}>
      <span style={{ width: `${(up / all) * 100}%`, background: "var(--up)" }} />
      <span style={{ width: `${(flat / all) * 100}%`, background: "var(--ink-3)" }} />
      <span style={{ width: `${(down / all) * 100}%`, background: "var(--down)" }} />
    </span>
  );
}

export function useMood() {
  return useApi<MarketMood>("/api/market/mood", 30_000);
}

export default function MarketBand() {
  const { data: m } = useMood();
  const idx = (m?.indices ?? []).filter((i) => i.code !== "000300" && i.code !== "899050");
  const L = m?.limits;
  return (
    <Link
      href="/market"
      className="flex h-full items-center gap-7 overflow-x-auto whitespace-nowrap px-5 text-[12px] transition-colors hover:bg-[#F2F2EE]/[.03] lg:px-6 [&::-webkit-scrollbar]:hidden"
      aria-label={t("打开市场页")}
    >
      {!m && <span className="text-ink-3">{t("读取大盘…")}</span>}
      {m && !idx.length && <span className="text-ink-3">{t("大盘行情暂时取不到")}</span>}
      {idx.map((i) => (
        <span key={i.code} className="flex items-baseline gap-2 tabular-nums">
          <span className="text-ink-2">{indexName(i.code, i.name, true)}</span>
          <span className="text-ink">{i.price.toFixed(2)}</span>
          <span className="font-[650]" style={{ color: tint(i.pct) }}>
            {pct(i.pct, 2)}
          </span>
        </span>
      ))}
      {m?.turnover ? (
        <span className="flex items-baseline gap-2 tabular-nums">
          <span className="text-ink-2">{t("成交额")}</span>
          <span>{yi(m.turnover)}</span>
        </span>
      ) : null}
      {m?.breadth && (
        <span className="flex items-center gap-2 tabular-nums">
          <span style={{ color: "var(--up)" }}>{t("涨 {n}", { n: m.breadth.up })}</span>
          <BreadthBar {...m.breadth} className="w-[96px]" />
          <span style={{ color: "var(--down)" }}>{t("跌 {n}", { n: m.breadth.down })}</span>
        </span>
      )}
      {L && (
        <span className="flex items-baseline gap-4 tabular-nums">
          <span>
            <span className="text-ink-2">{t("涨停")}</span> {L.zt}
          </span>
          <span>
            <span className="text-ink-2">{t("跌停")}</span> {L.dt}
          </span>
          <span>
            <span className="text-ink-2">{t("封板率")}</span> {plainPct(L.seal_rate)}
          </span>
          <span>
            <span className="text-ink-2">{t("最高")}</span> {t("{n} 板", { n: L.max_streak })}
          </span>
        </span>
      )}
      {m && <span className="ml-auto pl-4 text-ink-3">{m.trading ? t("盘中") : t("休市")}</span>}
    </Link>
  );
}
