"use client";

import { motion } from "motion/react";
import type { Position } from "@/lib/api";
import { C, toneColor } from "@/lib/lab";
import { signedYuan, wanText } from "./data";
import { t } from "@/lib/i18n";

type Row = { key: string; name: string; v: number; code?: string; missing?: boolean };

const signedWan = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${wanText(Math.abs(v))}`;

/**
 * Who made today's money: one row per holding, bars diverging from a centre zero line
 * (gains to the right in red, losses to the left in teal). Click a row to focus that stock.
 */
export default function Contribution({ positions, total, onPick, focus }: { positions: Position[]; total: number; onPick?: (code: string) => void; focus?: string | null }) {
  const known: Row[] = positions.filter((p) => p.day_pnl !== null).map((p) => ({ key: p.code, name: p.name, v: p.day_pnl ?? 0, code: p.code }));
  const rest = total - known.reduce((s, r) => s + r.v, 0);
  const missing = positions.filter((p) => p.day_pnl === null);
  const rows: Row[] = [...known.sort((a, b) => b.v - a.v)];
  if (missing.length && Math.abs(rest) >= 1) rows.push({ key: "missing", name: t("{n} 只缺行情", { n: missing.length }), v: rest, missing: true });
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.v)));
  const lead = rows.filter((r) => !r.missing).reduce<Row | null>((a, r) => (!a || (total >= 0 ? r.v > a.v : r.v < a.v) ? r : a), null);
  const gap = rows.find((r) => r.missing);
  const gapDominates = gap && Math.abs(gap.v) > Math.abs(lead?.v ?? 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="px-4 text-[13px] leading-5 text-[#F2F2EE]/60">
        {gapDominates && gap ? (
          <>
            {t("大部分来自缺行情的 {n} 只（", { n: missing.length })}
            <span className="tabular-nums" style={{ color: toneColor(gap.v) }}>
              {signedYuan(gap.v)}
            </span>
            {t("），补上股票代码才能拆开看")}
          </>
        ) : lead && Math.abs(lead.v) >= 1 ? (
          <>
            {total >= 0 ? t("出力最多的是") : t("拖累最大的是")} <span className="font-[650] text-[#F2F2EE]">{lead.name}</span>{" "}
            <span className="tabular-nums" style={{ color: toneColor(lead.v) }}>
              {signedYuan(lead.v)}
            </span>
          </>
        ) : (
          t("今天持仓几乎没动")
        )}
      </p>
      <ul className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {rows.map((r, i) => {
          const w = (Math.abs(r.v) / max) * 50;
          const up = r.v >= 0;
          const col = r.missing || r.v === 0 ? "rgba(242,242,238,.35)" : up ? C.up : C.down;
          const on = r.code && r.code === focus;
          return (
            <li key={r.key}>
              <button
                disabled={!r.code || !onPick}
                onClick={() => r.code && onPick?.(r.code)}
                className={`grid w-full grid-cols-[96px_1fr_76px] items-center gap-3 rounded-[10px] px-2 py-[7px] text-left transition-colors enabled:hover:bg-[#F2F2EE]/[.05] ${on ? "bg-[#F2F2EE]/[.07]" : ""}`}
              >
                <span className={`truncate text-[13px] ${r.missing ? "text-[#F2F2EE]/45" : "font-[600]"}`}>{r.name}</span>
                <span className="relative h-[14px]">
                  <span className="absolute inset-y-[-3px] left-1/2 w-px bg-[#F2F2EE]/20" />
                  <motion.span
                    className="absolute top-0 h-full rounded-[4px]"
                    style={{
                      [up ? "left" : "right"]: "50%",
                      width: `${Math.max(w, 0.6)}%`,
                      background: r.missing ? "repeating-linear-gradient(135deg, rgba(242,242,238,.28) 0 3px, transparent 3px 6px)" : `linear-gradient(${up ? 90 : 270}deg, color-mix(in srgb, ${col} 60%, transparent), ${col})`,
                      transformOrigin: up ? "left" : "right",
                      boxShadow: r.missing ? undefined : `0 0 12px -2px color-mix(in srgb, ${col} 55%, transparent)`,
                    }}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.05 * i, type: "spring", stiffness: 160, damping: 22 }}
                  />
                </span>
                <span className="text-right text-[13px] font-[650] tabular-nums" style={{ color: r.missing || r.v === 0 ? "rgba(242,242,238,.45)" : toneColor(r.v) }}>
                  {signedWan(r.v)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

    </div>
  );
}
