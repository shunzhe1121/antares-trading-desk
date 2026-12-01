"use client";

import { motion } from "motion/react";
import type { Margin, Position } from "@/lib/api";
import { C, toneColor } from "@/lib/lab";
import { DEFAULT_LIMITS, dropToRatio, type Limits, pctText, signedYuan, wanText, yuan } from "./data";
import { t } from "@/lib/i18n";

/** Today's loss budget: how much of the self-set daily limit is used. */
export function RiskBudget({ pnl, net, compact = false, bar = true, limits = DEFAULT_LIMITS }: { pnl: number; net: number; compact?: boolean; bar?: boolean; limits?: Limits }) {
  const limit = net * limits.daily_loss_pct;
  const used = Math.max(0, -pnl);
  const left = Math.max(0, limit - used);
  const share = limit ? Math.min(1, used / limit) : 0;
  const col = C.core;
  const hot = share >= 0.6; // nearly used up: the bar and number light up instead of changing colour
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12px] text-[#F2F2EE]/50">{t("今日亏损额度")}</span>
        <span className="text-[12px] tabular-nums text-[#F2F2EE]/50">{t("上限 {v}", { v: yuan(limit) })}</span>
      </div>
      {bar && (
        <div className="mt-1.5 h-[6px] overflow-hidden rounded-full bg-[#F2F2EE]/10">
          <motion.div className="h-full rounded-full" style={{ background: col, boxShadow: hot ? `0 0 10px ${C.core}` : undefined }} initial={{ width: "100%" }} animate={{ width: `${(1 - share) * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
        </div>
      )}
      {!compact && (
        <p className="mt-1.5 text-[13px] tabular-nums">
          {used === 0 ? (
            <>{t("还没动用，今天最多还能亏")} <span className={hot ? "lit font-[700]" : ""}>{yuan(left)}</span> {t("元")}</>
          ) : share >= 1 ? (
            <span className="lit font-[700]">{t("已用完，新开仓前先填检查单")}</span>
          ) : (
            <>{t("已用 {v}，还剩", { v: yuan(used) })} <span className={hot ? "lit font-[700]" : ""}>{yuan(left)}</span> {t("元")}</>
          )}
        </p>
      )}
    </div>
  );
}

/** A ruler from "no drop" to a 60% drop, with the broker's warning and call lines on it. */
export function MarginRuler({ margin, mv, vertical = false, limits = DEFAULT_LIMITS }: { margin?: Margin; mv: number; vertical?: boolean; limits?: Limits }) {
  const warn = dropToRatio(margin, mv, limits.margin_warn);
  const call = dropToRatio(margin, mv, limits.margin_call);
  const span = 0.6;
  const at = (x: number | null) => `${Math.min(1, (x ?? 0) / span) * 100}%`;
  const ratio = margin?.maintenance_ratio;
  if (!margin?.liability) {
    return <p className="text-[13px] text-[#F2F2EE]/50">{t("没有融资负债")}</p>;
  }
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12px] text-[#F2F2EE]/50">{t("离两融警戒线")}</span>
        <span className="text-[12px] tabular-nums text-[#F2F2EE]/50">
          {t("维保 {v}", { v: ratio ? `${Math.round(ratio * 100)}%` : "—" })}
          {/* rolled forward from the last broker figures (services.margin_payload); a week on, ask for new ones */}
          {!!margin.rolled_days && (
            <a
              href="/positions"
              title={t("按 {d} 的券商数推算了 {n} 个交易日，以券商为准", { d: margin.as_of ?? "", n: margin.rolled_days })}
              className={margin.rolled_days >= 5 ? "ml-1.5 font-[650] text-[#F2F2EE] underline decoration-[#F2F2EE]/30 underline-offset-2" : "ml-1.5"}
            >
              {margin.rolled_days >= 5 ? t("估算 · {n} 天未校准", { n: margin.rolled_days }) : t("估算")}
            </a>
          )}
        </span>
      </div>
      <div className={`relative mt-2 ${vertical ? "h-40 w-full" : "h-[22px]"}`}>
        {/* ticks every 10% */}
        <div className="absolute inset-x-0 top-[10px] h-px bg-[#F2F2EE]/20" />
        {[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((x) => (
          <span key={x} className="absolute top-[6px] h-[9px] w-px bg-[#F2F2EE]/25" style={{ left: at(x) }} />
        ))}
        <span className="absolute top-[2px] h-[17px] w-[2px] rounded" style={{ left: at(warn), background: "rgba(242,242,238,.55)" }} title={t("警戒线")} />
        <span className="absolute top-[2px] h-[17px] w-[2px] rounded" style={{ left: at(call), background: C.core, boxShadow: `0 0 8px ${C.core}` }} title={t("平仓线")} />
        <span className="absolute top-[5px] size-[11px] -translate-x-1/2 rounded-full" style={{ left: 0, background: C.core, boxShadow: `0 0 12px 2px ${C.core}88` }} />
      </div>
      <p className="mt-1 flex justify-between gap-3 whitespace-nowrap text-[12px] tabular-nums text-[#F2F2EE]/50" title={t("警戒线 {w}%，平仓线 {c}%", { w: Math.round(limits.margin_warn * 100), c: Math.round(limits.margin_call * 100) })}>
        <span>
          {t("持仓再跌")} <span className="text-[13px] font-[650] text-[#F2F2EE]">{warn !== null ? `${(warn * 100).toFixed(1)}%` : "—"}</span> {t("到警戒")}
        </span>
        <span>
          <span className="lit text-[13px] font-[700] text-[#F2F2EE]">{call !== null ? `${(call * 100).toFixed(1)}%` : "—"}</span> {t("到平仓")}
        </span>
      </p>
    </div>
  );
}

/** Holdings as a pickable list; the picked one drives the focus chart. */
export function HoldingList({ positions, focus, onPick, total }: { positions: Position[]; focus: string | null; onPick: (c: string) => void; total: number }) {
  return (
    <ul className="flex flex-col">
      {positions.map((p) => {
        const on = p.code === focus;
        const share = total ? p.mv / total : 0;
        const noQuote = p.code.startsWith("N:");
        return (
          <li key={p.code}>
            <button
              onClick={() => !noQuote && onPick(p.code)}
              disabled={noQuote}
              className={`group relative w-full px-4 py-3 text-left transition-colors ${on ? "bg-[#F2F2EE]/[.07]" : "hover:bg-[#F2F2EE]/[.04]"} disabled:cursor-default`}
            >
              {on && <motion.span layoutId="focus-bar" className="absolute inset-y-2 left-0 w-[3px] rounded-r" style={{ background: C.core, boxShadow: `0 0 10px ${C.core}` }} />}
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px] font-[650]">{p.name}</span>
                <span className="text-[14px] font-[650] tabular-nums" style={{ color: toneColor(p.day_pct) }}>
                  {pctText(p.day_pct)}
                </span>
              </span>
              <span className="mt-0.5 flex items-baseline justify-between gap-2 text-[12px] tabular-nums text-[#F2F2EE]/45">
                <span>{noQuote ? t("缺代码，暂无行情") : p.code}</span>
                <span>{wanText(p.mv)}</span>
              </span>
              <span className="mt-2 block h-[3px] rounded-full bg-[#F2F2EE]/[.07]">
                <span className="block h-full rounded-full" style={{ width: `${share * 100}%`, background: on ? C.core : "rgba(242,242,238,.35)" }} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Where today's money came from: one bar per holding, stacked from zero to the total. */
export function Waterfall({ positions, total, height = 200 }: { positions: Position[]; total: number; height?: number }) {
  const known = positions.filter((p) => p.day_pnl !== null).map((p) => ({ name: p.name, v: p.day_pnl ?? 0 }));
  const rest = total - known.reduce((s, x) => s + x.v, 0);
  const items = [...known.sort((a, b) => b.v - a.v), ...(Math.abs(rest) >= 1 ? [{ name: t("无行情的持仓"), v: rest }] : [])];
  let run = 0;
  const bars = items.map((it) => {
    const from = run;
    run += it.v;
    return { ...it, from, to: run };
  });
  const lo = Math.min(0, ...bars.map((b) => Math.min(b.from, b.to)));
  const hi = Math.max(0, ...bars.map((b) => Math.max(b.from, b.to)), total);
  const n = bars.length + 1;
  const y = (v: number) => 16 + (1 - (v - lo) / (hi - lo || 1)) * (height - 56);
  return (
    <div className="flex h-full w-full items-stretch gap-[6px] px-1" style={{ height }}>
      {[...bars, { name: t("合计"), v: total, from: 0, to: total }].map((b, i) => {
        const isTotal = i === n - 1;
        const top = y(Math.max(b.from, b.to));
        const h = Math.max(2, Math.abs(y(b.from) - y(b.to)));
        const col = isTotal ? C.core : b.v >= 0 ? C.up : C.down;
        return (
          <div key={b.name + i} className="relative flex-1" title={`${b.name} ${signedYuan(b.v)}`}>
            <motion.div
              className="absolute inset-x-0 rounded-[3px]"
              style={{ top, background: col, opacity: isTotal ? 0.9 : 0.85 }}
              initial={{ height: 0 }}
              animate={{ height: h }}
              transition={{ delay: 0.08 * i, type: "spring", stiffness: 140, damping: 18 }}
            />
            <span className="absolute inset-x-0 text-center text-[11px] font-[600] tabular-nums" style={{ top: top - 16, color: col }}>
              {b.v >= 0 ? "+" : "−"}
              {wanText(Math.abs(b.v))}
            </span>
            <span className="absolute inset-x-0 bottom-0 truncate text-center text-[11px] text-[#F2F2EE]/55">{b.name}</span>
          </div>
        );
      })}
    </div>
  );
}

export function AlertFeed({ alerts }: { alerts: { at: string; message: string; pushed: boolean }[] }) {
  if (!alerts.length) return <p className="px-4 py-3 text-[13px] text-[#F2F2EE]/45">{t("今天没有触发提醒")}</p>;
  return (
    <ul className="flex flex-col">
      {alerts.slice(0, 8).map((a, i) => (
        <li key={i} className="border-b border-[#F2F2EE]/[.06] px-4 py-2.5 last:border-0">
          <p className="text-[13px] leading-5">{a.message.replace(/^\[Antares\]\s*/, "")}</p>
          <p className="mt-0.5 text-[11px] tabular-nums text-[#F2F2EE]/40">
            {a.at.replace("T", " ").slice(5, 16)}{t("，")}{a.pushed ? t("已推送") : t("未推送")}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** A small Antares for dense layouts: glow strength follows today's move, the ring is the loss budget left.
 *  Its glow shares a layoutId with the big star, so expanding flies the glow into place. */
export function MiniStar({ pnl, pnlPct, net, size = 68, limits = DEFAULT_LIMITS, onClick, hideGlow = false }: { pnl: number; pnlPct: number | null | undefined; net: number; size?: number; limits?: Limits; onClick?: () => void; hideGlow?: boolean }) {
  const limit = net * limits.daily_loss_pct;
  const share = limit ? Math.min(1, Math.max(0, -pnl) / limit) : 0;
  const glow = Math.min(1, 0.45 + Math.abs(pnlPct ?? 0) * 4);
  const ringCol = C.core;
  const r = 30;
  const len = 2 * Math.PI * r;
  const g = size * 1.5;
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative shrink-0 rounded-full outline-offset-4"
      style={{ width: size, height: size }}
      aria-label={hideGlow ? t("收起星图，回到盯盘") : t("展开星图")}
      title={hideGlow ? t("收起星图") : t("展开星图。光环是今天还剩的亏损额度：{p}%", { p: Math.round((1 - share) * 100) })}
    >
      {!hideGlow && (
        <motion.span
          layoutId="antares-glow"
          className="absolute rounded-full"
          style={{
            left: (size - g) / 2,
            top: (size - g) / 2,
            width: g,
            height: g,
            opacity: glow,
            background: "radial-gradient(circle, rgba(255,255,255,1) 0%, rgba(242,242,238,.7) 9%, rgba(210,214,230,.22) 26%, rgba(160,165,190,.06) 44%, transparent 64%)",
          }}
          transition={{ type: "spring", stiffness: 90, damping: 18 }}
        />
      )}
      <svg viewBox="-36 -36 72 72" className="absolute inset-0 size-full transition-transform duration-300 group-hover:scale-110" aria-hidden>
        <circle r={r} fill="none" stroke="rgba(242,242,238,.1)" strokeWidth="1.5" />
        <motion.circle
          r={r}
          fill="none"
          stroke={ringCol}
          strokeWidth="2"
          strokeLinecap="round"
          transform="rotate(-90)"
          strokeDasharray={len}
          initial={{ strokeDashoffset: len }}
          animate={{ strokeDashoffset: len * share }}
          transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.3 }}
          style={{ filter: `drop-shadow(0 0 3px ${ringCol})` }}
        />
        {hideGlow && <path d="M-7 -7L7 7M7 -7L-7 7" stroke="rgba(242,242,238,.7)" strokeWidth="2" strokeLinecap="round" />}
      </svg>
    </button>
  );
}
