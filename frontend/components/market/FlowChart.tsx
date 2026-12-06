"use client";

import { useMemo, useState } from "react";
import type { IntelFlows } from "@/lib/api";
import { flow } from "@/lib/format";
import { t } from "@/lib/i18n";

/** The 240 trading minutes of a session, 09:31 … 11:30 and 13:01 … 15:00, in order. */
const MINUTES = (() => {
  const out: string[] = [];
  const add = (h0: number, m0: number, n: number) => {
    for (let i = 1; i <= n; i++) {
      const m = m0 + i;
      out.push(`${String(h0 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    }
  };
  add(9, 30, 120);
  add(13, 0, 120);
  return out;
})();
const AT = new Map(MINUTES.map((m, i) => [m, i]));

const W = 900;
const H = 320;
const PLOT = 700; // the curves; boards are named in the column to the right
const PAD = 14;

/**
 * Main-force net inflow through the session for the boards at both ends: money in climbs in the "up" colour,
 * money out falls in the "down" colour (money colours: these are flows of money). Hovering reads every curve
 * at that minute in the name column.
 */
export default function FlowChart({ curves }: { curves: IntelFlows["curves"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const lines = useMemo(
    () => curves.filter((c) => c.minutes.length > 1).map((c) => ({ ...c, pts: c.minutes.map(([m, v]) => [AT.get(m) ?? -1, v] as const).filter(([i]) => i >= 0) })),
    [curves],
  );
  if (!lines.length) return <p className="py-10 text-center text-[13px] text-ink-3">{t("暂时取不到")}</p>;
  const all = lines.flatMap((l) => l.pts.map(([, v]) => v));
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all);
  const x = (i: number) => (i / (MINUTES.length - 1)) * PLOT;
  const y = (v: number) => PAD + ((hi - v) / (hi - lo || 1)) * (H - 2 * PAD);
  const valueAt = (l: (typeof lines)[number], i: number) => {
    let v = l.pts[0][1];
    for (const [k, w] of l.pts) {
      if (k > i) break;
      v = w;
    }
    return v;
  };
  const shown = lines
    .map((l) => ({ l, v: hover === null ? l.pts[l.pts.length - 1][1] : valueAt(l, hover) }))
    .sort((a, b) => b.v - a.v);
  // the name column: in value order, pushed apart so names never overlap
  const gap = 17;
  const labelY: number[] = [];
  shown.forEach(({ v }, k) => {
    labelY.push(Math.max(y(v), k ? labelY[k - 1] + gap : PAD));
  });
  const over = labelY.length ? labelY[labelY.length - 1] - (H - PAD) : 0;
  if (over > 0) for (let k = labelY.length - 1; k >= 0; k--) labelY[k] = Math.min(labelY[k], (k === labelY.length - 1 ? H - PAD : labelY[k + 1] - gap));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const px = ((e.clientX - r.left) / r.width) * W;
        setHover(px <= PLOT ? Math.round((px / PLOT) * (MINUTES.length - 1)) : null);
      }}
      onMouseLeave={() => setHover(null)}
    >
      <line x1={0} x2={PLOT} y1={y(0)} y2={y(0)} stroke="rgba(242,242,238,.25)" />
      {[0, 60, 120, 180, 239].map((i) => (
        <text key={i} x={x(i)} y={H - 1} textAnchor={i === 0 ? "start" : i === 239 ? "end" : "middle"} className="fill-[var(--ink-3)] text-[11px]">
          {i === 120 ? "11:30/13:00" : MINUTES[i]}
        </text>
      ))}
      {lines.map((l) => {
        const end = l.pts[l.pts.length - 1][1];
        return (
          <path
            key={l.code}
            d={l.pts.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")}
            fill="none"
            stroke={end >= 0 ? "var(--up)" : "var(--down)"}
            strokeOpacity={l.held ? 1 : 0.75}
            strokeWidth={l.held ? 2.2 : 1.3}
          />
        );
      })}
      {hover !== null && (
        <>
          <line x1={x(hover)} x2={x(hover)} y1={PAD} y2={H - PAD} stroke="rgba(242,242,238,.45)" strokeDasharray="3 3" />
          <text x={Math.min(x(hover) + 6, PLOT - 40)} y={PAD + 2} className="fill-[var(--ink)] text-[12px] tabular-nums">
            {MINUTES[hover]}
          </text>
        </>
      )}
      {shown.map(({ l, v }, k) => (
        <text key={l.code} x={PLOT + 14} y={labelY[k] + 4} className="text-[12px] tabular-nums" fill={v >= 0 ? "var(--up)" : "var(--down)"}>
          <tspan className={l.held ? "font-[750]" : ""}>{l.name}</tspan>
          <tspan dx={6}>{flow(v)}</tspan>
        </text>
      ))}
    </svg>
  );
}
