"use client";

import { motion } from "motion/react";
import { ParticleText } from "@/components/bits";
import Starfield from "@/components/lab/Starfield";
import { C, moneyHex, toneColor, useFontsReady } from "@/lib/lab";
import { type Limits, pctText, signedYuan, yuan } from "./data";
import { t } from "@/lib/i18n";

/** The star at full size: today's number gathers out of dust, the ring around it is the loss budget left. */
export default function StarStage({ pnl, pnlPct, net, limits }: { pnl: number; pnlPct: number | null | undefined; net: number; limits: Limits }) {
  const fonts = useFontsReady(['800 100px "Mona Sans Variable"']);
  const limit = net * limits.daily_loss_pct;
  const share = limit ? Math.min(1, Math.max(0, -pnl) / limit) : 0;
  const ringCol = C.core;
  const r = 150;
  const len = 2 * Math.PI * r;
  return (
    <div className="relative h-full overflow-hidden">
      <Starfield count={180} />
      <motion.div
        layoutId="antares-glow"
        className="absolute size-[440px] rounded-full"
        style={{ left: "calc(50% - 220px)", top: "calc(50% - 220px)", background: "radial-gradient(circle, rgba(255,255,255,.95) 0%, rgba(242,242,238,.55) 8%, rgba(200,205,225,.16) 24%, rgba(150,155,180,.05) 42%, transparent 62%)" }}
        transition={{ type: "spring", stiffness: 90, damping: 18 }}
      />
      <svg viewBox="-180 -180 360 360" className="pointer-events-none absolute left-1/2 top-1/2 size-[min(400px,88%)] -translate-x-1/2 -translate-y-1/2" aria-hidden>
        <circle r={r} fill="none" stroke="rgba(242,242,238,.08)" strokeWidth="2" />
        <motion.circle
          r={r}
          fill="none"
          stroke={ringCol}
          strokeWidth="2.5"
          strokeLinecap="round"
          transform="rotate(-90)"
          strokeDasharray={len}
          initial={{ strokeDashoffset: len }}
          animate={{ strokeDashoffset: len * share }}
          transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1], delay: 0.5 }}
          style={{ filter: `drop-shadow(0 0 6px ${ringCol})` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="h-[100px] w-[min(360px,80%)]">
          {fonts && (
            <ParticleText
              text={signedYuan(pnl).replace("−", "-")}
              color={C.core}
              highlightColor={moneyHex(pnl)}
              fontFamily='"Mona Sans Variable"'
              fontWeight={850}
              fontSize="58px"
              particleSize={1.8}
              density={2.4}
              scatter={240}
              gatherDuration={1800}
              stagger={500}
              pointerRepel={50}
              repelRadius={90}
              style={{ minHeight: 0 }}
            />
          )}
        </div>
        <p className="text-[16px] font-[650] tabular-nums" style={{ color: toneColor(pnl) }}>
          {pctText(pnlPct)}
        </p>
      </div>
      <p className="pointer-events-none absolute bottom-3 left-5 text-[12px] tabular-nums text-[#F2F2EE]/50">{t("日亏损额度 {v}", { v: yuan(limit) })}</p>
    </div>
  );
}
