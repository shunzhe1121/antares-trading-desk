"use client";

import { animate, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { moneyHex } from "@/lib/lab";
import AntaresGalaxy, { CORE, WAVE_SPEED } from "./AntaresGalaxy";
import AntaresStar from "./AntaresStar";

type Emblem = "galaxy" | "star";
const EMBLEM_KEY = "antares.emblem";
import { type Limits, pctText, signedYuan, yuan } from "./data";
import { t } from "@/lib/i18n";

/** The Antares galaxy (components/desk/AntaresStar.tsx) with today's figure set in the dark lower left.
 *  The figure counts up while the galaxy unfolds; then a shock wave leaves the core, and a sheen runs
 *  across the figure at the moment the wave reaches it. Every click sends another wave. The figure is
 *  lit from the star's side: its gradient brightens towards where the star is. */
export default function StarStage({ pnl, pnlPct, net, leverage, limits }: { pnl: number; pnlPct: number | null | undefined; net: number; leverage: number | null | undefined; limits: Limits }) {
  // two emblems to choose between: the particle galaxy or the living star; remembered in this browser
  const [emblem, setEmblem] = useState<Emblem>("galaxy");
  useEffect(() => {
    try {
      if (localStorage.getItem(EMBLEM_KEY) === "star") setEmblem("star");
    } catch {}
  }, []);
  const choose = (e: Emblem) => {
    setEmblem(e);
    try {
      localStorage.setItem(EMBLEM_KEY, e);
    } catch {}
  };
  const limit = net * limits.daily_loss_pct;
  const used = limit ? Math.min(1, Math.max(0, -pnl) / limit) : 0;
  const [money, setMoney] = useState("#F2F2EE");
  useEffect(() => setMoney(moneyHex(pnl)), [pnl]);

  const box = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const font = Math.round(Math.min(88, Math.max(40, size.h * 0.13)));

  // where the figure sits relative to the star, in canvas heights (as AntaresStar measures)
  const [toStar, setToStar] = useState({ dx: 0.6, dy: 0.3 });
  useEffect(() => {
    const el = figure.current;
    const b = box.current;
    if (!el || !b) return;
    const r = el.getBoundingClientRect();
    const o = b.getBoundingClientRect();
    const x = (r.left + r.width / 2 - o.left - o.width / 2) / o.height;
    const y = -(r.top + r.height / 2 - o.top - o.height / 2) / o.height;
    setToStar({ dx: CORE.x - x, dy: CORE.y - y });
  }, [size, font]);
  const lightAngle = (Math.atan2(toStar.dx, toStar.dy) * 180) / Math.PI; // CSS: 0deg points up, 90deg right

  const reduced = useReducedMotion();
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  const [pulse, setPulse] = useState(0);
  const [sheen, setSheen] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const down = useRef({ x: 0, y: 0 });
  const sendWave = useCallback(() => {
    setPulse((p) => p + 1);
    const travel = Math.hypot(toStar.dx, toStar.dy) / WAVE_SPEED;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSheen((s) => s + 1), travel * 1000);
  }, [toStar]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // count up while the cloud swells, then let the first wave go
  useEffect(() => {
    if (reduced) {
      setShown(pnl);
      return;
    }
    const c = animate(last.current, pnl, { duration: 2.0, ease: [0.16, 1, 0.3, 1], onUpdate: setShown, onComplete: sendWave });
    last.current = pnl;
    return () => c.stop();
    // the wave timing reads the latest geometry through sendWave; re-running on it would restart the count
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pnl, reduced]);

  const text = signedYuan(Math.round(shown * 100) / 100);
  const lit = `color-mix(in oklab, ${money} 45%, #fff6ea)`;
  return (
    <div
      ref={box}
      className="relative h-full cursor-pointer overflow-hidden"
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onClick={(e) => {
        // a drag that turns the galaxy is not a click
        if (!reduced && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 6) sendWave();
      }}
    >
      {emblem === "galaxy" ? (
        <AntaresGalaxy input={{ pnlPct: pnlPct ?? 0, budgetLeft: 1 - used }} pulse={pulse} />
      ) : (
        <AntaresStar input={{ pnlPct: pnlPct ?? 0, net, leverage: leverage ?? 1, budgetLeft: 1 - used, money }} pulse={pulse} />
      )}
      <div className="absolute left-5 top-4 flex gap-1 rounded-full border border-[#F2F2EE]/15 bg-black/40 p-1 text-[12px]" onClick={(e) => e.stopPropagation()}>
        {(["galaxy", "star"] as const).map((k) => (
          <button
            key={k}
            onClick={() => choose(k)}
            className={`rounded-full px-3 py-1 transition-colors ${emblem === k ? "bg-[#F2F2EE] text-black" : "text-[#F2F2EE]/60 hover:text-[#F2F2EE]"}`}
          >
            {k === "galaxy" ? t("星系") : t("恒星")}
          </button>
        ))}
      </div>
      {/* a soft shade so the figure reads over bright gas */}
      <div className="pointer-events-none absolute bottom-0 left-0 h-[55%] w-[60%] bg-[radial-gradient(ellipse_at_15%_85%,rgba(0,0,0,.6)_0%,rgba(0,0,0,.25)_45%,transparent_72%)]" />
      <div ref={figure} className="pointer-events-none absolute bottom-[9%] left-[6%]">
        <motion.p className="text-[11px] tracking-[0.34em] text-[#F2F2EE]/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: 0.3 }}>
          {t("今日盈亏")}
        </motion.p>
        <motion.p
          className="readout relative mt-3 leading-none tabular-nums"
          style={{ fontSize: font, fontWeight: 360 }}
          initial={{ opacity: 0, filter: "blur(12px)" }}
          animate={{ opacity: 1, filter: "blur(0px)" }}
          transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
        >
          {/* the figure, lit from the star's side */}
          <span
            style={{
              backgroundImage: `linear-gradient(${lightAngle}deg, ${money} 35%, ${lit} 100%)`,
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              color: "transparent",
              filter: `drop-shadow(0 0 ${Math.round(font * 0.35)}px ${money}55)`,
            }}
          >
            {text}
          </span>
          {/* the sheen when the wave of light passes over it */}
          {sheen > 0 && (
            <motion.span
              key={sheen}
              aria-hidden
              className="absolute inset-0"
              style={{
                backgroundImage: "linear-gradient(100deg, transparent 38%, rgba(255,250,240,.95) 50%, transparent 62%)",
                backgroundSize: "300% 100%",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
              }}
              initial={{ backgroundPosition: "100% 0%", opacity: 1 }}
              animate={{ backgroundPosition: "0% 0%", opacity: [1, 1, 0] }}
              transition={{ duration: 0.9, ease: "easeOut" }}
            >
              {text}
            </motion.span>
          )}
        </motion.p>
        <motion.div className="mt-4 flex items-center gap-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: 1.4 }}>
          <span className="h-px w-10" style={{ background: `linear-gradient(90deg, ${money}, transparent)` }} />
          <span className="text-[14px] font-[600] tabular-nums" style={{ color: money }}>
            {pctText(pnlPct)}
          </span>
          <span className="text-[12px] tabular-nums text-[#F2F2EE]/45">{t("日亏损额度 {v}", { v: yuan(limit) })}</span>
        </motion.div>
      </div>
    </div>
  );
}
