"use client";

/* One stock's price over the time you traded it: daily closes, your average cost after each fill (dashed
   steps), the stretches you held it (bands), every buy and sell, and the ten trading days after a clearing
   sale. Trading days are evenly spaced, so weekends and holidays leave no gaps. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ArchiveDetail } from "@/lib/api";
import { money } from "@/lib/format";
import { t } from "@/lib/i18n";

const AFTER = 10;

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

/** Index of the first trading day on or after `date`. */
function at(dates: string[], date: string) {
  let lo = 0;
  let hi = dates.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] < date) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const fmtPrice = (v: number) => (v >= 100 ? v.toFixed(1) : v.toFixed(2));

export default function StockTrace({ d, focus, height = 260 }: { d: ArchiveDetail; focus?: { opened: string; closed: string | null }; height?: number }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pl = 6;
  const pr = 54;
  const pt = 22;
  const pb = 26;

  const g = useMemo(() => {
    const n = d.closes.length;
    if (!w || n < 2) return null;
    const dates = d.closes.map((c) => c.date);
    let a = 0;
    let b = n - 1;
    if (focus) {
      a = Math.max(0, at(dates, focus.opened) - 25);
      b = focus.closed ? Math.min(n - 1, at(dates, focus.closed) + AFTER + 5) : n - 1;
      if (b - a < 12) a = Math.max(0, b - 12);
    }
    const inRange = (i: number) => i >= a && i <= b;
    const steps: { i: number; cost: number | null }[] = [];
    for (const s of d.cost_steps) {
      const i = at(dates, s.date);
      if (steps.length && steps[steps.length - 1].i === i) steps[steps.length - 1].cost = s.avg_cost;
      else steps.push({ i, cost: s.avg_cost });
    }
    const costAt = (i: number) => {
      let c: number | null = null;
      for (const s of steps) if (s.i <= i) c = s.cost;
      return c;
    };
    // One marker per day and side: busy days can hold dozens of fills, so they are shown at their average price.
    const byDay = new Map<string, { i: number; side: "buy" | "sell"; qty: number; amount: number; n: number }>();
    for (const f of d.fills) {
      const i = at(dates, f.date);
      if (!inRange(i)) continue;
      const k = `${i}:${f.side}`;
      const g = byDay.get(k) ?? { i, side: f.side, qty: 0, amount: 0, n: 0 };
      g.qty += f.qty;
      g.amount += f.qty * f.price;
      g.n += 1;
      byDay.set(k, g);
    }
    const fills = [...byDay.values()].map((g) => ({ ...g, price: g.amount / g.qty }));
    const vals = [...d.closes.slice(a, b + 1).map((c) => c.close), ...fills.map((f) => f.price)];
    for (let i = a; i <= b; i++) {
      const c = costAt(i);
      if (c) vals.push(c);
    }
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const pad = (hi - lo || hi * 0.05 || 1) * 0.08;
    lo -= pad;
    hi += pad;
    const x = (i: number) => pl + ((i - a) / Math.max(1, b - a)) * (w - pl - pr);
    const y = (v: number) => pt + (1 - (v - lo) / (hi - lo)) * (height - pt - pb);

    let line = "";
    for (let i = a; i <= b; i++) line += `${i === a ? "M" : "L"}${x(i).toFixed(1)},${y(d.closes[i].close).toFixed(1)}`;

    let cost = "";
    steps.forEach((s, k) => {
      if (s.cost === null) return;
      const i0 = Math.max(s.i, a);
      const i1 = Math.min(k + 1 < steps.length ? steps[k + 1].i : b, b);
      if (i1 < a || i0 > b || i1 < i0) return;
      cost += `M${x(i0).toFixed(1)},${y(s.cost).toFixed(1)}H${x(i1).toFixed(1)}`;
    });

    const bands = d.rounds
      .map((r) => {
        const i0 = at(dates, r.opened);
        const i1 = r.closed ? at(dates, r.closed) : n - 1;
        return { i0: Math.max(i0, a), i1: Math.min(i1, b), focus: !!focus && r.opened === focus.opened, ok: i1 >= a && i0 <= b };
      })
      .filter((r) => r.ok);

    let after: { i0: number; i1: number } | null = null;
    if (focus?.closed) {
      const i0 = at(dates, focus.closed);
      if (i0 < n - 1) after = { i0, i1: Math.min(b, i0 + AFTER) };
    }
    const ticks = [a, Math.round(a + (b - a) / 2), b];
    return { a, b, dates, x, y, lo, hi, line, cost, bands, after, fills, costAt, ticks };
  }, [d, focus, w, height]);

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!g) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = (e.clientX - r.left - pl) / (w - pl - pr);
    setHover(Math.min(g.b, Math.max(g.a, Math.round(g.a + t * (g.b - g.a)))));
  };

  const h = hover !== null && g ? hover : null;
  const hx = h !== null && g ? g.x(h) : 0;
  const hc = h !== null ? d.closes[h] : null;
  const hCost = h !== null && g ? g.costAt(h) : null;
  const hFills = h !== null && g ? g.fills.filter((f) => f.i === h) : [];

  return (
    <div ref={box} className="relative w-full select-none" style={{ height }}>
      {g && (
        <svg width={w} height={height} className="block" onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <defs>
            <pattern id="after-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(242,242,238,.16)" strokeWidth="1" />
            </pattern>
          </defs>
          {g.bands.map((b, k) => (
            <rect key={k} x={g.x(b.i0)} y={pt - 8} width={Math.max(2, g.x(b.i1) - g.x(b.i0))} height={height - pt - pb + 8} fill={b.focus ? "rgba(242,242,238,.075)" : "rgba(242,242,238,.03)"} />
          ))}
          {g.after && (
            <g>
              <rect x={g.x(g.after.i0)} y={pt - 8} width={Math.max(2, g.x(g.after.i1) - g.x(g.after.i0))} height={height - pt - pb + 8} fill="url(#after-hatch)" />
              <text x={g.x(g.after.i0) + 4} y={pt - 12} className="fill-ink-3 text-[10px]">
                {t("卖出后 {n} 个交易日", { n: AFTER })}
              </text>
            </g>
          )}
          <path d={g.cost} fill="none" stroke="rgba(242,242,238,.55)" strokeWidth={1.2} strokeDasharray="4 3" />
          <path d={g.line} fill="none" stroke="#F2F2EE" strokeWidth={1.4} strokeLinejoin="round" />
          {g.fills.map((f, k) => {
            const fx = g.x(f.i);
            const fy = g.y(f.price);
            return f.side === "buy" ? (
              <path key={k} d={`M${fx},${fy + 4}l-4.5,8h9z`} fill="#F2F2EE" />
            ) : (
              <path key={k} d={`M${fx},${fy - 4}l-4.5,-8h9z`} fill="#000" stroke="#F2F2EE" strokeWidth={1.2} />
            );
          })}
          {[g.hi, (g.hi + g.lo) / 2, g.lo].map((v, k) => (
            <text key={k} x={w - pr + 8} y={g.y(v)} dominantBaseline="middle" className="fill-ink-3 text-[10px] tabular-nums">
              {fmtPrice(v)}
            </text>
          ))}
          {g.ticks.map((i, k) => (
            <text key={k} x={g.x(i)} y={height - 8} textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"} className="fill-ink-3 text-[10px] tabular-nums">
              {g.dates[i]}
            </text>
          ))}
          {h !== null && hc && (
            <g>
              <line x1={hx} x2={hx} y1={pt - 8} y2={height - pb} stroke="rgba(242,242,238,.4)" />
              <circle cx={hx} cy={g.y(hc.close)} r={3} fill="#F2F2EE" />
            </g>
          )}
        </svg>
      )}
      {g && h !== null && hc && (
        <div
          className="pointer-events-none absolute top-0 z-10 min-w-[150px] rounded-[10px] border border-line-2 bg-black/90 px-3 py-2 text-[12px] leading-5 backdrop-blur"
          style={hx > w / 2 ? { right: w - hx + 10 } : { left: hx + 10 }}
        >
          <p className="tabular-nums text-ink-2">{hc.date}</p>
          <p className="tabular-nums">{t("收盘 {v}", { v: fmtPrice(hc.close) })}</p>
          {hCost !== null && <p className="tabular-nums text-ink-2">{t("持仓成本 {v}", { v: fmtPrice(hCost) })}</p>}
          {hFills.map((f, k) => (
            <p key={k} className="tabular-nums font-[650]">
              {f.n > 1
                ? f.side === "buy"
                  ? t("买 {q} 股（{n} 笔，均价 {p}）", { q: money(f.qty), n: f.n, p: fmtPrice(f.price) })
                  : t("卖 {q} 股（{n} 笔，均价 {p}）", { q: money(f.qty), n: f.n, p: fmtPrice(f.price) })
                : f.side === "buy"
                  ? t("买 {q} 股，{p}", { q: money(f.qty), p: fmtPrice(f.price) })
                  : t("卖 {q} 股，{p}", { q: money(f.qty), p: fmtPrice(f.price) })}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
