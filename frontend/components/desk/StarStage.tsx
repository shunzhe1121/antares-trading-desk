"use client";

import { motion } from "motion/react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { moneyHex, toneColor } from "@/lib/lab";
import { type Limits, pctText, signedYuan, yuan } from "./data";
import { t } from "@/lib/i18n";

const AntaresStar = dynamic(() => import("./AntaresStar"), { ssr: false });

/** The star at full size (components/desk/AntaresStar.tsx), with today's number set beneath it. */
export default function StarStage({ pnl, pnlPct, net, leverage, limits }: { pnl: number; pnlPct: number | null | undefined; net: number; leverage: number | null | undefined; limits: Limits }) {
  const limit = net * limits.daily_loss_pct;
  const used = limit ? Math.min(1, Math.max(0, -pnl) / limit) : 0;
  const [money, setMoney] = useState("#F2F2EE");
  useEffect(() => setMoney(moneyHex(pnl)), [pnl]);
  return (
    <div className="relative h-full overflow-hidden">
      {/* the glow the small star on the cockpit grows into, under the canvas while it loads */}
      <motion.div
        layoutId="antares-glow"
        className="absolute size-[440px] rounded-full"
        style={{ left: "calc(50% - 220px)", top: "calc(50% - 250px)", background: "radial-gradient(circle, rgba(255,255,255,.55) 0%, rgba(242,242,238,.25) 10%, rgba(200,205,225,.08) 28%, transparent 60%)" }}
        transition={{ type: "spring", stiffness: 90, damping: 18 }}
      />
      <AntaresStar input={{ pnlPct: pnlPct ?? 0, net, leverage: leverage ?? 1, budgetLeft: 1 - used, money }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-[9%] flex flex-col items-center">
        <motion.p
          className="readout text-[44px] font-[800] leading-none tabular-nums md:text-[52px]"
          style={{ color: toneColor(pnl), textShadow: `0 0 28px ${money}66` }}
          initial={{ opacity: 0, filter: "blur(14px)", letterSpacing: "0.3em" }}
          animate={{ opacity: 1, filter: "blur(0px)", letterSpacing: "0em" }}
          transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.4 }}
        >
          {signedYuan(pnl)}
        </motion.p>
        <motion.p
          className="mt-2 text-[15px] font-[650] tabular-nums"
          style={{ color: toneColor(pnl) }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 1.2 }}
        >
          {pctText(pnlPct)}
        </motion.p>
      </div>
      <p className="pointer-events-none absolute bottom-3 left-5 text-[12px] tabular-nums text-[#F2F2EE]/50">{t("日亏损额度 {v}", { v: yuan(limit) })}</p>
    </div>
  );
}
