"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useApi, type Position } from "@/lib/api";
import { C, toneColor, weekday } from "@/lib/lab";
import type { StockFocus } from "./data";
import { pctText, signedYuan, yuan } from "./data";
import { PAGES, isCurrent } from "./pages";
import { msg, t } from "@/lib/i18n";

const FocusChart = dynamic(() => import("./FocusChart"), { ssr: false });

export function Brand({ asOf, warming }: { asOf?: string; warming?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-3">
      <span className="leading-tight">
        <span className="block text-[15px] font-[750]" style={{ fontStretch: "115%" }}>
          Antares
        </span>
        <span className="block text-[11px] text-[#F2F2EE]/45">{warming ? t("正在下载行情…") : weekday(asOf)}</span>
      </span>
    </div>
  );
}

/** App-style rail on the left edge: the star mark, then the pages. */
export function SideRail() {
  const path = usePathname();
  const { data: health } = useApi<{ demo?: boolean }>("/api/health");
  return (
    <nav aria-label={t("主导航")} className="sticky top-0 hidden h-svh flex-col items-center gap-1 border-r border-[#F2F2EE]/[.08] py-4 md:flex">
      <span className="relative mb-5 grid size-9 place-items-center" aria-label="Antares">
        <span className="absolute inset-0 rounded-full blur-[7px]" style={{ background: C.core, opacity: 0.45 }} />
        <span className="relative size-3.5 rounded-full" style={{ background: "#FFFFFF" }} />
      </span>
      {PAGES.map(({ href, label: n, icon: Icon }) => {
        const on = isCurrent(path, href);
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`group flex w-[52px] flex-col items-center gap-1 rounded-[14px] py-2 text-[10px] transition-colors ${on ? "bg-[#F2F2EE]/10 text-[#F2F2EE]" : "text-[#F2F2EE]/45 hover:text-[#F2F2EE]/90"}`}>
            <Icon className="size-[19px] transition-transform group-active:scale-90" strokeWidth={on ? 2.1 : 1.6} />
            {t(n)}
          </Link>
        );
      })}
      {health?.demo && (
        <span className="mt-auto rounded-full bg-[#F2F2EE] px-2 py-[3px] text-[10px] font-[650] text-black">{t("演示数据")}</span>
      )}
    </nav>
  );
}

export function Panel({ title, aside, children, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-h-0 min-w-0 flex-col ${className}`}>
      {(title || aside) && (
        <header className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-3.5">
          <h2 className="text-[13px] font-[600] text-[#F2F2EE]/80">{title}</h2>
          {aside && <div className="text-[12px] text-[#F2F2EE]/45">{aside}</div>}
        </header>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

/** Header facts for the holding in focus plus its chart. */
export function FocusPanel({ focus, position }: { focus?: StockFocus; position?: Position }) {
  const last = focus?.closes.at(-1)?.close ?? position?.price;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-end gap-x-7 gap-y-2 px-5 pt-4">
        <div>
          <p className="text-[12px] text-[#F2F2EE]/45">{t("盯住的这一只")}</p>
          <p className="text-[26px] font-[750] leading-tight">
            {position?.name ?? focus?.name ?? "—"} <span className="text-[14px] font-[500] text-[#F2F2EE]/45">{position?.code}</span>
          </p>
        </div>
        <Fact k={t("现价")} v={last ? last.toFixed(2) : "—"} />
        <Fact k={t("今日")} v={pctText(position?.day_pct)} c={toneColor(position?.day_pct)} />
        <Fact k={t("成本")} v={focus?.avg_cost ? focus.avg_cost.toFixed(2) : "—"} />
        <Fact k={t("浮盈")} v={position ? `${signedYuan(position.pnl)}（${pctText(position.pnl_pct, 1)}）` : "—"} c={toneColor(position?.pnl)} />
        <Fact k={t("持有")} v={position?.hold_days !== null && position?.hold_days !== undefined ? t("{n} 天", { n: position.hold_days }) : "—"} />
        <Fact k={t("仓位")} v={position?.share_of_net ? t("{p}% 净资产", { p: Math.round(position.share_of_net * 100) }) : "—"} />
      </div>
      <div className="relative min-h-0 flex-1 px-2 pb-2 pt-3">
        {focus?.closes.length ? (
          <FocusChart data={focus} />
        ) : (
          <p className="grid h-full place-items-center text-[13px] text-[#F2F2EE]/45">{t("暂无行情")}</p>
        )}
        <p className="pointer-events-none absolute left-5 top-3 flex gap-4 text-[11px] text-[#F2F2EE]/50">
          <span><span style={{ color: C.core }}>▲</span> {t("你的买入")}</span>
          <span><span style={{ color: "rgba(242,242,238,.55)" }}>▼</span> {t("你的卖出")}</span>
          <span>{t("虚线是持仓成本")}</span>
        </p>
      </div>
    </div>
  );
}

function Fact({ k, v, c }: { k: string; v: string; c?: string }) {
  return (
    <div>
      <p className="text-[11px] text-[#F2F2EE]/45">{k}</p>
      <p className="text-[16px] font-[650] tabular-nums" style={{ color: c }}>
        {v}
      </p>
    </div>
  );
}

export const money = yuan;
