"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Position } from "@/lib/api";
import { pctText, signedYuan, wanText } from "./data";
import { numLocale, t } from "@/lib/i18n";

const money = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");
const TILT = { x: -24, z: -4 }; // the ring is seen from a little above
const BIG = { w: 316, h: 468 }; // the presented card
const SLOT_RY = -8; // the presented card's slight turn towards the ring

export type Sector = { industry: string; pct: number | null };

/** The card face. `big` is the presented layout; the ring uses the small one. */
function Face({ p, share, big = false, lit = false }: { p: Position; share: number; big?: boolean; lit?: boolean }) {
  return (
    <span
      className={`flex h-full w-full flex-col justify-between overflow-hidden border text-left ${big ? "rounded-[26px] p-7" : "rounded-[16px] p-3.5"}`}
      style={{
        borderColor: lit ? "rgba(242,242,238,.7)" : "rgba(242,242,238,.14)",
        background: "linear-gradient(165deg, #1d1d1d 0%, #070707 62%)",
        boxShadow: lit ? "0 0 0 1px rgba(242,242,238,.2), 0 0 40px rgba(242,242,238,.2), 0 30px 60px -20px #000" : "0 20px 40px -20px #000, inset 0 1px 0 rgba(242,242,238,.12)",
      }}
    >
      <span>
        <span className={`block font-[760] leading-tight ${big ? "text-[32px]" : "text-[15px]"}`}>{p.name}</span>
        <span className={`mt-1 block tabular-nums text-[#F2F2EE]/45 ${big ? "text-[14px]" : "text-[10px]"}`}>{p.code.startsWith("N:") ? t("缺代码") : p.code}</span>
      </span>
      <span>
        <span className={`block text-[#F2F2EE]/45 ${big ? "text-[13px]" : "text-[10px]"}`}>{t("今日")}</span>
        <span className={`readout mt-1 block ${big ? "text-[56px]" : "text-[22px]"}`} style={{ color: money(p.day_pct) }}>
          {pctText(p.day_pct)}
        </span>
        {big && (
          <span className="mt-2 block text-[15px] font-[650] tabular-nums" style={{ color: money(p.day_pnl) }}>
            {p.day_pnl === null ? "—" : signedYuan(p.day_pnl)}
          </span>
        )}
        <span className={`block h-[2px] rounded-full bg-[#F2F2EE]/10 ${big ? "mt-6" : "mt-2.5"}`}>
          <span className="block h-full rounded-full bg-[#F2F2EE]" style={{ width: `${share * 100}%`, boxShadow: lit ? "0 0 8px #F2F2EE" : undefined }} />
        </span>
        <span className={`mt-2 flex justify-between tabular-nums ${big ? "text-[14px]" : "text-[10px]"}`}>
          <span className="text-[#F2F2EE]/60">
            {wanText(p.mv)}
            {big && t("，占持仓 {p}%", { p: Math.round(share * 100) })}
          </span>
          <span style={{ color: money(p.pnl) }}>
            {big && t("浮盈 ")}
            {pctText(p.pnl_pct, 1)}
          </span>
        </span>
      </span>
    </span>
  );
}

/** A card with the same face on both sides, so it reads whichever way round it is. */
function TwoSided({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="absolute inset-0 [backface-visibility:hidden]">{children}</span>
      <span className="absolute inset-0 [backface-visibility:hidden]" style={{ transform: "rotateY(180deg)" }}>
        {children}
      </span>
    </>
  );
}

/** The back of a drawn card: everything about the holding at a glance. The ring keeps the short face. */
function DetailFace({ p, share, sector, lite = false }: { p: Position; share: number; sector?: Sector; lite?: boolean }) {
  const cell = (label: string, value: ReactNode, tone?: number | null) => (
    <span className="min-w-0">
      <span className="block text-[11px] text-[#F2F2EE]/45">{label}</span>
      <span className="mt-0.5 block truncate text-[15px] font-[650] tabular-nums" style={{ color: money(tone) }}>
        {value}
      </span>
    </span>
  );
  const plan = p.plan;
  // where the price sits between your stop and target (or 2x the risk above entry when no target)
  const lo = plan?.stop ?? 0;
  const hi = plan ? plan.target ?? plan.buy + 2 * (plan.buy - plan.stop) : 0;
  const at = plan && hi > lo ? Math.min(1, Math.max(0, (p.price - lo) / (hi - lo))) : 0;
  return (
    <span
      className="flex h-full w-full flex-col overflow-hidden rounded-[26px] border p-6 text-left"
      style={{
        borderColor: "rgba(242,242,238,.7)",
        background: "linear-gradient(160deg, #1f1f1f 0%, #0b0b0b 48%, #050505 100%)",
        // the soft glow is costly to redraw on a moving 3D layer, so a card in flight goes without it
        boxShadow: lite ? "0 0 0 1px rgba(242,242,238,.2)" : "0 0 0 1px rgba(242,242,238,.2), 0 0 48px rgba(242,242,238,.18), 0 40px 80px -30px #000",
      }}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[26px] font-[760] leading-tight">{p.name}</span>
          <span className="mt-1 block text-[12px] tabular-nums text-[#F2F2EE]/45">
            {p.code.startsWith("N:") ? t("缺代码") : p.code}
            {p.hold_days !== null && t(" · 持有 {n} 天", { n: p.hold_days })}
          </span>
        </span>
        {sector && (
          <span className="mt-1 shrink-0 rounded-full border border-[#F2F2EE]/20 px-2.5 py-1 text-right text-[11px] leading-tight tabular-nums">
            <span className="block text-[#F2F2EE]/70">{sector.industry}</span>
            <span style={{ color: money(sector.pct) }}>{pctText(sector.pct, 2)}</span>
          </span>
        )}
      </span>

      <span className="mt-5 flex items-end justify-between gap-3 border-t border-[#F2F2EE]/10 pt-4">
        <span>
          <span className="block text-[11px] text-[#F2F2EE]/45">{t("今日")}</span>
          <span className="readout mt-1 block text-[44px] leading-none" style={{ color: money(p.day_pct) }}>
            {pctText(p.day_pct)}
          </span>
        </span>
        <span className="pb-1 text-right text-[16px] font-[700] tabular-nums" style={{ color: money(p.day_pnl) }}>
          {p.day_pnl === null ? "—" : signedYuan(p.day_pnl)}
        </span>
      </span>

      <span className="mt-5 grid grid-cols-2 gap-x-5 gap-y-3.5">
        {cell(t("现价"), p.price ? p.price.toFixed(2) : "—")}
        {cell(t("成本"), p.avg_cost ? p.avg_cost.toFixed(2) : "—")}
        {cell(t("持股"), t("{n} 股", { n: Math.round(p.qty).toLocaleString(numLocale()) }))}
        {cell(t("市值"), `${wanText(p.mv)}（${Math.round(share * 100)}%）`)}
        {cell(t("浮盈"), `${signedYuan(p.pnl)} ${pctText(p.pnl_pct, 1)}`, p.pnl)}
        {cell(t("本轮已兑现"), p.round ? signedYuan(p.round.realized) : "—", p.round?.realized)}
      </span>

      <span className="mt-5 block border-t border-[#F2F2EE]/10 pt-4">
        {plan ? (
          <>
            <span className="flex justify-between text-[11px] tabular-nums text-[#F2F2EE]/55">
              <span>{t("止损 {v}", { v: plan.stop.toFixed(2) })}</span>
              <span>{plan.target ? t("目标 {v}", { v: plan.target.toFixed(2) }) : t("未设目标")}</span>
            </span>
            <span className="relative mt-2 block h-[6px]">
              <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#F2F2EE]/25" />
              <span className="absolute top-1/2 size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F2F2EE] shadow-[0_0_10px_#F2F2EE]" style={{ left: `${at * 100}%` }} />
            </span>
            <span className="mt-1.5 block text-[11px] tabular-nums text-[#F2F2EE]/45">{t("距止损 {v}", { v: pctText(p.price && plan.stop ? plan.stop / p.price - 1 : null, 1) })}</span>
          </>
        ) : (
          <span className="block text-[12px] text-[#F2F2EE]/40">{t("没有计划卡")}</span>
        )}
      </span>

      <span className="mt-auto flex justify-between pt-4 text-[11px] tabular-nums text-[#F2F2EE]/55">
        <span>
          {p.round ? t("本轮 买 {b} 卖 {s}", { b: p.round.buys, s: p.round.sells }) : ""}
          {p.round && p.round.adds_below_cost > 0 ? t("，补仓 {n}", { n: p.round.adds_below_cost }) : ""}
        </span>
        <span>{p.history && p.history.rounds > 0 ? t("以前 {r} 轮，赚 {w}", { r: p.history.rounds, w: p.history.wins }) : t("第一次做")}</span>
      </span>
    </span>
  );
}

/** Light that crosses a card once when it lands, and the ripple it sends out under it. */
function Landing() {
  return (
    <>
      <span aria-hidden className="card-ripple pointer-events-none absolute left-1/2 top-1/2 -z-10 size-full rounded-[40px] border border-[#F2F2EE]/50" />
      <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[26px]">
        <span className="card-glint absolute inset-y-[-20%] left-0 w-[40%]" />
      </span>
    </>
  );
}

type Pose = { x: number; y: number; scale: number; rx: number; ry: number; rz: number };
type Flight = { id: number; code: string; from: Pose; to: Pose; back: boolean };

/** cubic-bezier(x1, y1, x2, y2) as a function of time, like CSS. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const a = (p1: number, p2: number) => 1 - 3 * p2 + 3 * p1;
  const b = (p1: number, p2: number) => 3 * p2 - 6 * p1;
  const c = (p1: number) => 3 * p1;
  const at = (t: number, p1: number, p2: number) => ((a(p1, p2) * t + b(p1, p2)) * t + c(p1)) * t;
  const slope = (t: number, p1: number, p2: number) => 3 * a(p1, p2) * t * t + 2 * b(p1, p2) * t + c(p1);
  return (x: number) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const d = slope(t, x1, x2);
      if (Math.abs(d) < 1e-6) break;
      t -= (at(t, x1, x2) - x) / d;
    }
    return at(Math.min(1, Math.max(0, t)), y1, y2);
  };
}
const OUT_EASE = bezier(0.3, 0.05, 0.12, 1); // eases in briefly, then a long, soft settle
const BACK_EASE = bezier(0.45, 0, 0.2, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** The draw as one continuous curve, sampled into keyframes so it never stops between stages: the card
 *  rises out of the ring on a bezier arc and swells a little, turns over in the middle of the flight, tilts
 *  with the motion and lands still. Played by the browser's compositor (Web Animations), so a busy page
 *  cannot make it stutter. Going home is the same, lower and quicker. */
function flightFrames(f: Flight): Keyframe[] {
  const { from, to, back } = f;
  const ease = back ? BACK_EASE : OUT_EASE;
  const ctrl = back
    ? { x: lerp(from.x, to.x, 0.5), y: Math.max(from.y, to.y) + 50 }
    : { x: lerp(from.x, to.x, 0.18), y: Math.min(from.y, to.y) - 90 };
  const N = 48;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const u = ease(t);
    const v = 1 - u;
    const x = v * v * from.x + 2 * v * u * ctrl.x + u * u * to.x;
    const y = v * v * from.y + 2 * v * u * ctrl.y + u * u * to.y;
    const arc = Math.sin(Math.PI * u); // 0 at both ends
    const turn = smooth(Math.min(1, Math.max(0, (u - 0.12) / 0.7)));
    const scale = lerp(from.scale, to.scale, u) + (back ? -0.08 : 0.12) * arc;
    const rx = lerp(from.rx, to.rx, u) + (back ? 6 : 10) * arc;
    const ry = lerp(from.ry, to.ry, turn);
    const rz = lerp(from.rz, to.rz, u) + (back ? 4 : -6) * arc;
    frames.push({
      offset: t,
      transform: `translate3d(${(x - BIG.w / 2).toFixed(2)}px, ${(y - BIG.h / 2).toFixed(2)}px, 0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg) scale(${scale.toFixed(4)})`,
    });
  }
  return frames;
}

/** One card in flight. It is animated outside React, so nothing re-renders while it moves. */
function Flyer({ f, onLand, children }: { f: Flight; onLand: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const landed = useRef(onLand);
  landed.current = onLand;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const frames = flightFrames(f);
    const anim = el.animate(frames, { duration: f.back ? 620 : 980, easing: "linear", fill: "forwards" });
    anim.onfinish = () => landed.current();
    return () => anim.cancel();
  }, [f]);
  return (
    <div
      ref={ref}
      className="absolute left-0 top-0 [transform-style:preserve-3d] [will-change:transform]"
      style={{ width: BIG.w, height: BIG.h, transform: (flightFrames(f)[0].transform as string) ?? undefined }}
    >
      {children}
    </div>
  );
}

/**
 * Holdings as a spinning fan of two-sided cards on a vertical spine. Each card points outward along a
 * radius (like a rolodex), so the ring only gets denser as holdings grow, never wider. Picking a card
 * (click, the ledger below, or arrow keys) lifts it out of the ring and flies it, turning, to the
 * presentation spot beside the fan; the previous one flies back into its slot. Drag to spin.
 */
export default function HoldingOrbit({ positions, word, focus, onPick, sectors = {} }: {
  positions: Position[];
  word: ReactNode;
  focus: string | null;
  onPick: (code: string) => void;
  /** Each holding's industry board and how it is doing today, keyed by code. */
  sectors?: Record<string, Sector>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const n = Math.max(positions.length, 1);
  const step = 360 / n;
  const state = useRef({ angle: 0, vel: 0.12, down: false, dragging: false, lastX: 0, moved: 0 });
  const [size, setSize] = useState({ w: 168, h: 226, inner: 56, wide: true });
  const [shown, setShown] = useState<string | null>(focus); // the card sitting in the presentation spot
  const [flights, setFlights] = useState<Flight[]>([]);
  const reduced = useRef(false);
  const total = positions.reduce((s, p) => s + p.mv, 0);
  const pickedCode = (positions.find((p) => p.code === focus) ?? positions[0])?.code ?? null;
  const byCode = (c: string | null) => positions.find((p) => p.code === c);

  useEffect(() => {
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fit = () => {
      const vw = window.innerWidth;
      setSize(vw < 768 ? { w: 112, h: 150, inner: 26, wide: false } : { w: 168, h: 226, inner: 56, wide: true });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  useEffect(() => {
    const s = state.current;
    if (reduced.current) s.vel = 0;
    let raf = 0;
    const tick = () => {
      if (!s.dragging) {
        s.angle += s.vel;
        s.vel += ((reduced.current ? 0 : 0.12) - s.vel) * 0.02; // ease a flick back down to the idle spin
      }
      ringRef.current?.style.setProperty("--a", `${s.angle}deg`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /** Where a card currently is, as seen on screen: centre, scale against the presented size, and its turn. */
  const ringPose = (code: string): Pose | null => {
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(code)}"]`);
    const root = rootRef.current?.getBoundingClientRect();
    if (!el || !root) return null;
    const r = el.getBoundingClientRect();
    const i = positions.findIndex((p) => p.code === code);
    const ry = ((((state.current.angle + i * step) % 360) + 540) % 360) - 180;
    return { x: r.left + r.width / 2 - root.left, y: r.top + r.height / 2 - root.top, scale: size.w / BIG.w, rx: TILT.x, ry, rz: TILT.z };
  };
  const slotPose = (): Pose | null => {
    const el = slotRef.current?.getBoundingClientRect();
    const root = rootRef.current?.getBoundingClientRect();
    if (!el || !root) return null;
    return { x: el.left + el.width / 2 - root.left, y: el.top + el.height / 2 - root.top, scale: 1, rx: 0, ry: SLOT_RY, rz: 0 };
  };

  // A new pick: the old card flies home, the new one flies out. Without room for the spot (phones) or
  // with reduced motion, it just switches.
  useLayoutEffect(() => {
    if (pickedCode === shown) return;
    if (!size.wide || reduced.current || !shown) {
      setShown(pickedCode);
      return;
    }
    const slot = slotPose();
    const next: Flight[] = [];
    const out = pickedCode ? ringPose(pickedCode) : null;
    const home = ringPose(shown);
    // The presented card shows its back (detail) face, which sits at 180° inside the flying card.
    const shownRy = SLOT_RY + 180;
    if (slot && home) {
      const ry = home.ry + 360 * Math.round((shownRy - home.ry) / 360); // home the short way round
      next.push({ id: Date.now(), code: shown, from: { ...slot, ry: shownRy }, to: { ...home, ry }, back: true });
    }
    // turn over in the direction it already faces, so the flip never reverses mid-air
    if (slot && out && pickedCode) next.push({ id: Date.now() + 1, code: pickedCode, from: out, to: { ...slot, ry: out.ry >= 0 ? shownRy : shownRy - 360 }, back: false });
    setFlights((f) => [...f, ...next]);
    setShown(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedCode, size.wide]);

  const land = (f: Flight) => {
    setFlights((fs) => fs.filter((x) => x.id !== f.id));
    if (!f.back) setShown(f.code);
  };

  // Drag only takes over once the pointer has really moved, so a plain click still reaches the card.
  const down = (e: React.PointerEvent) => {
    const s = state.current;
    s.down = true;
    s.dragging = false;
    s.lastX = e.clientX;
    s.moved = 0;
  };
  const move = (e: React.PointerEvent) => {
    const s = state.current;
    if (!s.down) return;
    const dx = e.clientX - s.lastX;
    s.lastX = e.clientX;
    s.moved += Math.abs(dx);
    if (!s.dragging && s.moved > 6) {
      s.dragging = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (s.dragging) {
      s.angle += dx * 0.3;
      s.vel = dx * 0.3;
    }
  };
  const up = () => {
    state.current.down = false;
    state.current.dragging = false;
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const i = positions.findIndex((p) => p.code === pickedCode);
    onPick(positions[(i + (e.key === "ArrowRight" ? 1 : -1) + n) % n].code);
  };

  const away = new Set([...(shown ? [shown] : []), ...flights.map((f) => f.code)]); // out of the ring right now
  const r0 = size.inner + size.w / 2;
  const presented = byCode(shown);

  return (
    <div ref={rootRef} className="relative h-full w-full select-none outline-none" onKeyDown={key} tabIndex={0} role="listbox" aria-label={t("持仓卡片，点一张拿出来看，左右方向键切换")}>
      {/* the wordmark: soft, scan-lined white type drifting sideways behind everything */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden">
        <div className="orbit-marquee flex w-max whitespace-nowrap">
          {[0, 1].map((k) => (
            <span
              key={k}
              className="px-[6vw] font-[850] leading-none text-[#F2F2EE]"
              style={{
                fontSize: "min(17vw, 230px)",
                fontStretch: "125%",
                letterSpacing: "-0.03em",
                opacity: 0.36,
                filter: "blur(2.4px)",
                WebkitMaskImage: "repeating-linear-gradient(0deg, #000 0 2px, rgba(0,0,0,.25) 2px 5px)",
                maskImage: "repeating-linear-gradient(0deg, #000 0 2px, rgba(0,0,0,.25) 2px 5px)",
              }}
            >
              {word}
            </span>
          ))}
        </div>
      </div>

      <div
        className={`absolute inset-y-0 left-0 cursor-grab touch-pan-y [perspective:1100px] active:cursor-grabbing ${size.wide ? "right-[38%]" : "right-0"}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div className="absolute inset-0 grid place-items-center [transform-style:preserve-3d]">
          <div ref={ringRef} className="absolute [transform-style:preserve-3d]" style={{ transform: `rotateX(${TILT.x}deg) rotateZ(${TILT.z}deg) rotateY(var(--a))`, width: 0, height: 0 }}>
            <span aria-hidden className="absolute h-[300px] w-px -translate-x-1/2 -translate-y-1/2 bg-gradient-to-b from-transparent via-[#F2F2EE]/40 to-transparent" />
            {positions.map((p, i) => {
              const out = size.wide && away.has(p.code);
              const lit = !size.wide && p.code === pickedCode;
              return (
                <button
                  key={p.code}
                  data-card={p.code}
                  role="option"
                  aria-selected={p.code === pickedCode}
                  tabIndex={-1}
                  onClick={() => state.current.moved < 6 && onPick(p.code)}
                  className="absolute cursor-pointer [transform-style:preserve-3d]"
                  style={{ width: size.w, height: size.h, left: -size.w / 2, top: -size.h / 2, transform: `rotateY(${i * step}deg) translateX(${r0}px)` }}
                  aria-label={t("{name}，今日 {v}", { name: p.name, v: pctText(p.day_pct) })}
                >
                  {out ? (
                    // the empty slot it was taken from
                    <TwoSided>
                      <span className="block h-full w-full rounded-[16px] border border-dashed border-[#F2F2EE]/20" />
                    </TwoSided>
                  ) : (
                    <TwoSided>
                      <Face p={p} share={total ? p.mv / total : 0} lit={lit} />
                    </TwoSided>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {size.wide && (
        <>
          {/* the presentation spot */}
          <div className="pointer-events-none absolute inset-y-0 right-[6%] flex w-[30%] items-center justify-center [perspective:1000px]">
            <div ref={slotRef} className="relative" style={{ width: BIG.w, height: BIG.h, transform: `rotateY(${SLOT_RY}deg)` }}>
              {presented && (
                <span key={presented.code} className="absolute inset-0">
                  <DetailFace p={presented} share={total ? presented.mv / total : 0} sector={sectors[presented.code]} />
                  <Landing />
                </span>
              )}
            </div>
          </div>

          {/* cards in flight between the ring and the spot */}
          <div className="pointer-events-none absolute inset-0 [perspective:1100px]">
            {flights.map((f) => {
              const p = byCode(f.code);
              if (!p) return null;
              const share = total ? p.mv / total : 0;
              return (
                <Flyer key={f.id} f={f} onLand={() => land(f)}>
                  {/* front: the face it had in the ring; back: the detail it turns over to */}
                  <span className="absolute inset-0 [backface-visibility:hidden]">
                    <Face p={p} share={share} big />
                  </span>
                  <span className="absolute inset-0 [backface-visibility:hidden]" style={{ transform: "rotateY(180deg)" }}>
                    <DetailFace p={p} share={share} sector={sectors[p.code]} lite />
                  </span>
                </Flyer>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
