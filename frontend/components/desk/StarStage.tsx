"use client";

import { animate, motion, useReducedMotion } from "motion/react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { moneyHex, toneColor } from "@/lib/lab";
import { type Limits, pctText, signedYuan, yuan } from "./data";
import { t } from "@/lib/i18n";

const AntaresStar = dynamic(() => import("./AntaresStar"), { ssr: false });
const DISC_SHARE = 0.25; // keep equal to AntaresStar.DISC_SHARE (that module loads only in the browser)

/** Antares in eclipse (components/desk/AntaresStar.tsx) with today's number set in the black disc.
 *  The number counts up while the corona lights; a click flares the corona and the number answers. */
export default function StarStage({ pnl, pnlPct, net, leverage, limits }: { pnl: number; pnlPct: number | null | undefined; net: number; leverage: number | null | undefined; limits: Limits }) {
  const limit = net * limits.daily_loss_pct;
  const used = limit ? Math.min(1, Math.max(0, -pnl) / limit) : 0;
  const [money, setMoney] = useState("#F2F2EE");
  useEffect(() => setMoney(moneyHex(pnl)), [pnl]);

  // the disc's size on screen decides the number's size
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(480);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setH(e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const disc = h * DISC_SHARE * 2;
  const text = signedYuan(pnl);
  const font = Math.min(64, (disc * 0.78) / (text.length * 0.6));

  // count up from zero (or from the last figure) as the corona lights
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? pnl : 0);
  const last = useRef(0);
  useEffect(() => {
    if (reduced) {
      setShown(pnl);
      return;
    }
    const c = animate(last.current, pnl, { duration: 2.0, ease: [0.16, 1, 0.3, 1], onUpdate: setShown });
    last.current = pnl;
    return () => c.stop();
  }, [pnl, reduced]);

  const [flare, setFlare] = useState(0);
  return (
    <div ref={box} className="relative h-full cursor-pointer overflow-hidden" onClick={() => setFlare((f) => f + 1)}>
      {/* the glow the small star on the cockpit grows into, under the canvas while it loads */}
      <motion.div
        layoutId="antares-glow"
        className="absolute rounded-full"
        style={{ width: disc * 1.6, height: disc * 1.6, left: `calc(50% - ${disc * 0.8}px)`, top: `calc(50% - ${disc * 0.8}px)`, background: "radial-gradient(circle, transparent 0%, transparent 30%, rgba(242,242,238,.18) 32%, rgba(200,205,225,.05) 45%, transparent 62%)" }}
        transition={{ type: "spring", stiffness: 90, damping: 18 }}
      />
      <AntaresStar input={{ pnlPct: pnlPct ?? 0, leverage: leverage ?? 1, budgetLeft: 1 - used, money }} flare={flare} />
      {/* the eclipsing disc: DOM, so the bloom cannot grey it */}
      <div
        className="pointer-events-none absolute rounded-full"
        style={{ width: disc, height: disc, left: `calc(50% - ${disc / 2}px)`, top: `calc(50% - ${disc / 2}px)`, background: "radial-gradient(circle at 50% 50%, #050506 0%, #020203 70%, #000 100%)", boxShadow: "0 0 1px 0.5px rgba(0,0,0,.9)" }}
      />
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <motion.p
          key={flare}
          className="readout font-[800] leading-none tabular-nums"
          style={{ fontSize: font, color: toneColor(pnl), textShadow: `0 0 ${font * 0.5}px ${money}55` }}
          initial={flare ? { scale: 1.09, filter: "brightness(1.6)" } : { opacity: 0, filter: "blur(12px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px) brightness(1)" }}
          transition={flare ? { type: "spring", stiffness: 260, damping: 14 } : { duration: 1.2, ease: [0.16, 1, 0.3, 1], delay: 0.2 }}
        >
          {signedYuan(Math.round(shown * 100) / 100)}
        </motion.p>
        <motion.p
          className="mt-[0.5em] font-[650] tabular-nums"
          style={{ fontSize: Math.max(12, font * 0.32), color: toneColor(pnl) }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.9 }}
          transition={{ duration: 0.8, delay: 1.4 }}
        >
          {pctText(pnlPct)}
        </motion.p>
      </div>
      <p className="pointer-events-none absolute bottom-3 left-5 text-[12px] tabular-nums text-[#F2F2EE]/50">{t("日亏损额度 {v}", { v: yuan(limit) })}</p>
    </div>
  );
}
