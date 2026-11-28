"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Versus } from "@/lib/api";
import { C, DISPLAY } from "@/lib/lab";
import { shortUnit, t } from "@/lib/i18n";

/** Monotone cubic path through points, so the lines never overshoot the data. */
function smooth(pts: [number, number][]) {
  if (pts.length < 2) return "";
  const n = pts.length;
  const dx = pts.slice(1).map((p, i) => p[0] - pts[i][0]);
  const m = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (dx[i] || 1));
  const t = pts.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2));
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i][0] + h},${pts[i][1] + t[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

const wanLabel = (v: number) => `${v > 0 ? "+" : ""}${shortUnit(v)}`;

type Props = { data: Versus; height?: number; accent?: string; glow?: boolean };

/** Your cumulative P&L and the same money in the index, both from 0. Labelled at their ends. */
export default function VersusLines({ data, height = 260, accent = C.core, glow = true }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(360);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setShown(true), { threshold: 0.35 });
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  const g = useMemo(() => {
    const series = [
      { key: "actual", name: t("你的盈亏"), data: data.actual, color: accent, width: 2.5, dash: "" },
      { key: "bench", name: t("沪深300"), data: data.benchmark, color: "rgba(242,242,238,.45)", width: 1.5, dash: "6 5" },
    ];
    const all = series.flatMap((s) => s.data);
    const lo = Math.min(0, ...all);
    const hi = Math.max(0, ...all);
    const padR = 92;
    const padY = 18;
    const n = Math.max(data.days.length - 1, 1);
    const x = (i: number) => (i / n) * (w - padR);
    const y = (v: number) => padY + (1 - (v - lo) / (hi - lo || 1)) * (height - padY * 2);
    const lines = series.map((s) => {
      const pts = s.data.map((v, i) => [x(i), y(v)] as [number, number]);
      const end = pts[pts.length - 1] ?? [0, 0];
      return { ...s, d: smooth(pts), end, labelY: end[1], last: s.data[s.data.length - 1] ?? 0 };
    });
    // Keep end labels from colliding.
    const ends = [...lines].sort((a, b) => a.end[1] - b.end[1]);
    for (let i = 1; i < ends.length; i++) if (ends[i].labelY - ends[i - 1].labelY < 38) ends[i].labelY = ends[i - 1].labelY + 38;
    return { lines, zero: y(0), area: `${lines[0].d} L${lines[0].end[0]},${y(0)} L0,${y(0)} Z` };
  }, [data, w, height, accent]);

  return (
    <div ref={wrap} className="relative w-full" style={{ height }}>
      <svg width={w} height={height} className="overflow-visible" role="img" aria-label={t("盈亏与沪深300对比")}>
        <defs>
          <linearGradient id="sl-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={accent} stopOpacity=".28" />
            <stop offset="1" stopColor={accent} stopOpacity="0" />
          </linearGradient>
          <filter id="sl-glow" x="-10%" y="-50%" width="120%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>
        <line x1={0} x2={w - 92} y1={g.zero} y2={g.zero} stroke="rgba(242,242,238,.14)" strokeDasharray="2 6" />
        <path d={g.area} fill="url(#sl-area)" style={{ opacity: shown ? 1 : 0, transition: "opacity 1.2s 0.9s" }} />
        {g.lines.map((l, i) => (
          <g key={l.key}>
            {glow && i === 0 && <path d={l.d} fill="none" stroke={l.color} strokeWidth={8} filter="url(#sl-glow)" opacity={0.55} pathLength={1} strokeDasharray="1" strokeDashoffset={shown ? 0 : 1} style={{ transition: "stroke-dashoffset 1.6s cubic-bezier(.16,1,.3,1)" }} />}
            <path
              d={l.d}
              fill="none"
              stroke={l.color}
              strokeWidth={l.width}
              strokeLinecap="round"
              pathLength={l.dash ? undefined : 1}
              strokeDasharray={l.dash || "1"}
              strokeDashoffset={l.dash ? 0 : shown ? 0 : 1}
              style={l.dash ? { opacity: shown ? 1 : 0, transition: `opacity 1s ${0.4 + i * 0.2}s` } : { transition: `stroke-dashoffset 1.6s cubic-bezier(.16,1,.3,1) ${i * 0.12}s` }}
            />
            <circle cx={l.end[0]} cy={l.end[1]} r={i === 0 ? 4 : 2.5} fill={l.color} style={{ opacity: shown ? 1 : 0, transition: "opacity .4s 1.4s" }} />
            <text x={l.end[0] + 10} y={l.labelY} dy="-0.15em" fill={l.color} style={{ font: `600 13px ${DISPLAY}`, opacity: shown ? 1 : 0, transition: "opacity .4s 1.5s" }}>
              {l.name}
            </text>
            <text x={l.end[0] + 10} y={l.labelY} dy="1.05em" fill={l.color} style={{ font: `500 12px ${DISPLAY}`, fontVariantNumeric: "tabular-nums", opacity: shown ? 0.8 : 0, transition: "opacity .4s 1.5s" }}>
              {wanLabel(l.last)}
            </text>
          </g>
        ))}
        {data.days.length > 1 && (
          <>
            <text x={0} y={height + 4} fill={C.dust} style={{ font: `500 11px ${DISPLAY}` }}>{data.days[0]}</text>
            <text x={w - 92} y={height + 4} textAnchor="end" fill={C.dust} style={{ font: `500 11px ${DISPLAY}` }}>{data.days[data.days.length - 1]}</text>
          </>
        )}
      </svg>
    </div>
  );
}
