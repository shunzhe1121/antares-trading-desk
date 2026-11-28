"use client";

/* The archive's one big effect: every round you have ever traded, exposed onto a dial like a long-exposure
   photo of the night sky. Time runs clockwise from the top (first trade) round to the top again (today);
   each round is an arc on its own ring, from first buy to the clearing sale. Short trades are points of
   light, long holds are trails. The dot at the end is the result, in money colours; a round still held
   ends in a white light that is still burning. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ArchiveRound } from "@/lib/api";
import { t } from "@/lib/i18n";

const DAY = 86_400_000;
const GAP = 0.34; // radians left open at the top, between the first trade and today
const TAU = Math.PI * 2;

type Trail = { r: ArchiveRound; lane: number; s: number; e: number; open: boolean };

const ms = (d: string) => Date.parse(`${d}T00:00:00`);

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Pack rounds onto rings: a round goes on the outermost ring where it does not touch the previous one. */
function pack(rounds: ArchiveRound[], start: number, end: number, minDur: number, gapDur: number): { trails: Trail[]; lanes: number } {
  const ends: number[] = [];
  const trails: Trail[] = [];
  const sorted = [...rounds].sort((a, b) => a.opened.localeCompare(b.opened));
  for (const r of sorted) {
    const s = ms(r.opened);
    const e = Math.max(r.closed ? ms(r.closed) : end, s + minDur);
    let lane = ends.findIndex((x) => x + gapDur <= s);
    if (lane < 0) lane = ends.push(0) - 1;
    ends[lane] = e;
    trails.push({ r, lane, s, e, open: !r.closed });
  }
  return { trails, lanes: ends.length };
}

export default function StarTrails({ rounds, today, lit, hot, center, onHot, onPick }: {
  rounds: ArchiveRound[];
  today: string;
  /** Ids that pass the current filters; null = no filter. Others fade to almost nothing. */
  lit: Set<string> | null;
  /** A round id or a stock code to light up. */
  hot: string | null;
  center: ReactNode;
  onHot: (id: string | null) => void;
  onPick: (r: ArchiveRound) => void;
}) {
  const [box, w] = useWidth<HTMLDivElement>();
  const size = Math.max(0, Math.min(w, 560));

  const geo = useMemo(() => {
    if (!size || !rounds.length) return null;
    const c = size / 2;
    const R = c - 34;
    const rIn = R * 0.5;
    const start = Math.min(...rounds.map((r) => ms(r.opened))) - 3 * DAY;
    const end = Math.max(ms(today), start + DAY);
    const span = end - start;
    const msPerPx = span / (R * (TAU - GAP));
    const { trails, lanes } = pack(rounds, start, end, 2.5 * msPerPx, 6 * msPerPx);
    const step = lanes > 1 ? Math.min(11, (R - rIn) / (lanes - 1)) : 0;
    const ang = (t: number) => GAP / 2 + ((t - start) / span) * (TAU - GAP);
    const pt = (a: number, r: number) => [c + r * Math.sin(a), c - r * Math.cos(a)] as const;
    const maxPeak = Math.max(...rounds.map((r) => r.peak_cost), 1);
    const maxPnl = Math.max(...rounds.map((r) => Math.abs(r.pnl)), 1);

    const drawn = trails.map((t) => {
      const rad = R - t.lane * step;
      const a0 = ang(t.s);
      const a1 = ang(t.e);
      const [x0, y0] = pt(a0, rad);
      const [x1, y1] = pt(a1, rad);
      const d = `M${x0.toFixed(1)},${y0.toFixed(1)} A${rad.toFixed(1)},${rad.toFixed(1)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)},${y1.toFixed(1)}`;
      const size01 = Math.sqrt(t.r.peak_cost / maxPeak);
      return {
        ...t,
        d,
        x1,
        y1,
        width: 0.9 + 1.9 * size01,
        alpha: 0.42 + 0.45 * size01,
        dot: 1.6 + 3.6 * Math.sqrt(Math.abs(t.r.pnl) / maxPnl),
        delay: 0.15 + ((t.s - start) / span) * 1.5,
      };
    });

    // Year marks outside the outer ring, a faint dot for every month.
    const marks: { a: number; year?: number }[] = [];
    const d0 = new Date(start);
    for (let y = d0.getFullYear(), m = d0.getMonth() + 1; ; m++) {
      if (m > 11) {
        y += 1;
        m = 0;
      }
      const t = new Date(y, m, 1).getTime();
      if (t > end) break;
      marks.push({ a: ang(t), year: m === 0 ? y : undefined });
    }
    return { c, R, rIn, step, drawn, marks, pt, startLabel: new Date(start + 3 * DAY) };
  }, [size, rounds, today]);

  const hit = (t: Trail) => (hot ? t.r.id === hot || t.r.code === hot : false);
  const anyHot = !!hot && !!geo?.drawn.some(hit);

  return (
    <div ref={box} className="w-full">
      {geo && (
        <div className="relative mx-auto" style={{ width: size, height: size }}>
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block overflow-visible" onPointerLeave={() => onHot(null)} aria-hidden>
            <defs>
              <filter id="trail-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="2.4" result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* the dial: outer scale, month dots, year ticks */}
            <circle cx={geo.c} cy={geo.c} r={geo.R + 9} fill="none" stroke="rgba(242,242,238,.10)" />
            {geo.marks.map((m, i) => {
              const [x, y] = geo.pt(m.a, geo.R + 9);
              if (m.year === undefined) return <circle key={i} cx={x} cy={y} r={0.9} fill="rgba(242,242,238,.28)" />;
              const [xa, ya] = geo.pt(m.a, geo.R + 4);
              const [xb, yb] = geo.pt(m.a, geo.R + 15);
              const [xl, yl] = geo.pt(m.a, geo.R + 26);
              return (
                <g key={i}>
                  <line x1={xa} y1={ya} x2={xb} y2={yb} stroke="rgba(242,242,238,.55)" />
                  <text x={xl} y={yl} textAnchor="middle" dominantBaseline="middle" className="fill-ink-2 text-[11px] tabular-nums">
                    {m.year}
                  </text>
                </g>
              );
            })}
            {(() => {
              const [xs, ys] = geo.pt(GAP / 2, geo.R + 22);
              const [xe, ye] = geo.pt(TAU - GAP / 2, geo.R + 22);
              return (
                <>
                  <text x={xs + 4} y={ys} textAnchor="start" dominantBaseline="middle" className="fill-ink-3 text-[10px]">
                    {t("{d} 起", { d: `${geo.startLabel.getFullYear()}.${String(geo.startLabel.getMonth() + 1).padStart(2, "0")}` })}
                  </text>
                  <text x={xe - 4} y={ye} textAnchor="end" dominantBaseline="middle" className="fill-ink text-[10px] font-[650]">
                    {t("今天")}
                  </text>
                </>
              );
            })()}

            {/* trails */}
            {geo.drawn.map((t) => {
              const on = hit(t);
              const shown = !lit || lit.has(t.r.id);
              const opacity = !shown ? 0.07 : anyHot && !on ? 0.28 : 1;
              const money = t.r.pnl > 0 ? "var(--up)" : t.r.pnl < 0 ? "var(--down)" : "var(--ink-2)";
              return (
                <g key={t.r.id} style={{ opacity, transition: "opacity .25s" }}>
                  <path
                    d={t.d}
                    pathLength={1}
                    fill="none"
                    stroke="#F2F2EE"
                    strokeOpacity={on ? 1 : t.alpha}
                    strokeWidth={on ? t.width + 1.2 : t.width}
                    strokeLinecap="round"
                    className="trail-in"
                    style={{ animationDelay: `${t.delay}s` }}
                    filter={on ? "url(#trail-glow)" : undefined}
                  />
                  {t.open ? (
                    <circle cx={t.x1} cy={t.y1} r={3.2} fill="#FFFFFF" filter="url(#trail-glow)" className="trail-dot" style={{ animationDelay: `${t.delay + 0.5}s` }} />
                  ) : (
                    <circle cx={t.x1} cy={t.y1} r={on ? t.dot + 1 : t.dot} className="trail-dot" style={{ fill: money, animationDelay: `${t.delay + 0.5}s` }} />
                  )}
                  {shown && (
                    <path
                      d={t.d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(geo.step, 7)}
                      strokeLinecap="round"
                      className="cursor-pointer"
                      onPointerEnter={() => onHot(t.r.id)}
                      onClick={() => onPick(t.r)}
                    />
                  )}
                </g>
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="text-center" style={{ width: geo.rIn * 1.5 }}>
              {center}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
