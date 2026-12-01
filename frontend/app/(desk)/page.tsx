"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import Contribution from "@/components/desk/Contribution";
import { pctText, signedYuan, useDesk } from "@/components/desk/data";
import { AlertFeed, HoldingList, MarginRuler, MiniStar, RiskBudget } from "@/components/desk/Instruments";
import { Brand, FocusPanel, Panel } from "@/components/desk/Shell";
import RiskBanner from "@/components/desk/RiskBanner";
import StarStage from "@/components/desk/StarStage";
import HeldSectors from "@/components/market/HeldSectors";
import MarketBand from "@/components/market/MarketBand";
import { ErrorNote } from "@/components/ui";
import { toneColor } from "@/lib/lab";
import { t } from "@/lib/i18n";

/** A-share session in Beijing time: weekdays 9:15 to 15:00. Outside it the desk opens on the star. */
function inSession(now = new Date()) {
  const bj = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
  const day = bj.getDay();
  const mins = bj.getHours() * 60 + bj.getMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins < 15 * 60;
}

/**
 * Today: a trading cockpit during the session. The small star in the header expands into the
 * full star view (today's number and the loss budget); after the close that view opens by default.
 */
export default function Today() {
  const d = useDesk();
  const [star, setStar] = useState(false);
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem("antares.star");
    } catch {}
    setStar(saved !== null ? saved === "1" : !inSession());
  }, []);
  const toggle = (v: boolean) => {
    setStar(v);
    try {
      sessionStorage.setItem("antares.star", v ? "1" : "0");
    } catch {}
  };

  const pnl = d.dash?.today_pnl ?? 0;
  const net = d.margin?.net_asset ?? 0;
  const focusPos = d.positions.find((p) => p.code === d.focusCode);
  const line = "border-[#F2F2EE]/[.08]";

  return (
    <div className="bg-[radial-gradient(70%_50%_at_50%_0%,#101010_0%,#000_70%)] lg:grid lg:h-svh lg:min-h-[760px] lg:grid-rows-[84px_auto_40px_minmax(0,1fr)] lg:overflow-hidden">
      <header className={`flex flex-wrap items-center gap-x-9 gap-y-4 border-b px-5 py-4 lg:flex-nowrap lg:px-6 lg:py-0 ${line}`}>
        <Brand asOf={d.dash?.as_of} warming={d.warming} />
        <div className="flex shrink-0 items-center gap-4">
          <MiniStar pnl={pnl} pnlPct={d.dash?.today_pnl_pct} net={net} limits={d.limits} onClick={() => toggle(!star)} hideGlow={star} />
          <div>
            <p className="text-[12px] text-[#F2F2EE]/50" title={d.dash?.pnl_missing?.length ? t("不含缺行情的：{names}", { names: d.dash.pnl_missing.join(t("、")) }) : undefined}>
              {t("今日盈亏")}{d.dash?.pnl_missing?.length ? t("（不含 {n} 只缺行情的）", { n: d.dash.pnl_missing.length }) : ""}
            </p>
            <p className="flex items-baseline gap-3">
              <span className="text-[34px] font-[800] leading-none tracking-[-0.02em] tabular-nums" style={{ color: toneColor(pnl), fontStretch: "120%" }}>
                {d.dash ? signedYuan(pnl) : "—"}
              </span>
              <span className="text-[15px] font-[650] tabular-nums" style={{ color: toneColor(pnl) }}>
                {pctText(d.dash?.today_pnl_pct)}
              </span>
            </p>
          </div>
        </div>
        <div className="w-full shrink-0 sm:w-[240px]">
          <RiskBudget pnl={pnl} net={net} limits={d.limits} bar={false} />
        </div>
        <div className="w-full shrink-0 lg:ml-auto lg:w-[400px]">
          <MarginRuler margin={d.margin} mv={d.totalMv} limits={d.limits} />
        </div>
      </header>
      <div>
        <RiskBanner coolAt={d.limits.dd_cool} />
      </div>
      <div className={`h-[40px] border-b ${line}`}>
        <MarketBand />
      </div>

      {d.error && (
        <div className="p-4">
          <ErrorNote error={d.error} />
        </div>
      )}

      <div className="lg:grid lg:min-h-0 lg:grid-cols-[272px_minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)_300px]">
        <Panel title={t("持仓 {n} 只", { n: d.positions.length })} className={`border-b lg:row-span-2 lg:border-b-0 lg:border-r ${line}`}>
          <div className="max-h-[360px] overflow-y-auto lg:h-full lg:max-h-none lg:pb-4">
            {d.dash && !d.positions.length && !net ? (
              <p className="px-4 py-3 text-[13px] leading-6 text-[#F2F2EE]/60">
                {t("还没有交易记录。")}
                <Link href="/settings" className="ml-1 text-[#F2F2EE] underline decoration-[#F2F2EE]/30 underline-offset-4">
                  {t("去设置页导入交割单")}
                </Link>
              </p>
            ) : (
              <HoldingList positions={d.positions} focus={d.focusCode} onPick={(c) => (d.pick(c), toggle(false))} total={d.totalMv} />
            )}
          </div>
        </Panel>

        <div className={`relative h-[420px] border-b lg:h-auto lg:min-h-0 ${line}`}>
          <AnimatePresence mode="popLayout" initial={false}>
            {star ? (
              <motion.div key="star" className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
                <StarStage pnl={pnl} pnlPct={d.dash?.today_pnl_pct} net={net} leverage={d.margin?.leverage} limits={d.limits} />
                <button onClick={() => toggle(false)} className="absolute right-4 top-4 rounded-full border border-[#F2F2EE]/15 bg-black/40 px-3.5 py-1.5 text-[12px] text-[#F2F2EE]/80 backdrop-blur hover:text-[#F2F2EE]">
                  {t("回到盯盘")}
                </button>
              </motion.div>
            ) : (
              <motion.div key="chart" className="absolute inset-0" initial={{ opacity: 0, filter: "blur(6px)" }} animate={{ opacity: 1, filter: "blur(0px)" }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
                <FocusPanel focus={d.focus} position={focusPos} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <Panel title={t("提醒")} className={`border-b lg:border-l ${line}`}>
          <div className="max-h-[280px] overflow-y-auto lg:h-full lg:max-h-none">
            <AlertFeed alerts={d.alerts} />
          </div>
        </Panel>

        <Panel title={t("今天的钱从哪来")} aside={d.dash && <span style={{ color: toneColor(pnl) }}>{t("合计 {v}", { v: signedYuan(pnl) })}</span>} className={`border-b lg:border-b-0 ${line}`}>
          <div className="h-[260px] lg:h-full">
            <Contribution positions={d.positions} total={pnl} focus={d.focusCode} onPick={(c) => (d.pick(c), toggle(false))} />
          </div>
        </Panel>

        <Panel title={t("持仓所在板块")} aside={<Link href="/market" className="hover:text-ink">{t("全部板块")}</Link>} className={`lg:border-l ${line}`}>
          <div className="h-[300px] lg:h-full">
            <HeldSectors onPick={(c) => (d.pick(c), toggle(false))} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
