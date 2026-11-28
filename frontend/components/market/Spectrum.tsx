"use client";

/* The market page's one big effect: today's move distribution as a spectrum. Every share in the market
   falls into one band from limit down (left) to limit up (right); the bars rise in on load and glow in
   proportion to how crowded their band is. */
import type { MarketMood } from "@/lib/api";
import { msg, t } from "@/lib/i18n";

/** Bucket keys whose labels (engine/mood.dist_label) are words rather than percentages. */
const DIST_WORDS: Record<number, string> = { 11: msg("涨停"), [-11]: msg("跌停"), 0: msg("平") };

export default function Spectrum({ dist }: { dist: MarketMood["distribution"] }) {
  const max = Math.max(1, ...dist.map((d) => d.count));
  const total = dist.reduce((a, d) => a + d.count, 0);
  return (
    <div>
      <div className="flex h-[260px] items-end gap-[3px] md:gap-[6px]" role="img" aria-label={t("涨跌分布，共 {n} 只", { n: total })}>
        {dist.map((d, i) => {
          const h = (d.count / max) * 100;
          const color = d.key > 0 ? "var(--up)" : d.key < 0 ? "var(--down)" : "var(--ink-2)";
          const strength = 0.35 + 0.65 * (d.count / max);
          const edge = Math.abs(d.key) === 11;
          return (
            <div key={d.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              <span className="mb-1.5 text-[10px] tabular-nums text-ink-2 md:text-[11px]">{d.count || ""}</span>
              <span
                className="spectrum-bar w-full rounded-t-[3px]"
                style={{
                  height: `${Math.max(h, d.count ? 1.2 : 0)}%`,
                  background: color,
                  opacity: strength,
                  boxShadow: d.count ? `0 0 ${8 + 22 * (d.count / max)}px color-mix(in srgb, ${color} ${Math.round(45 * strength)}%, transparent)` : undefined,
                  animationDelay: `${0.05 + Math.abs(i - 11) * 0.035}s`,
                  outline: edge && d.count ? "1px solid rgba(242,242,238,.7)" : undefined,
                  outlineOffset: 2,
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-[3px] border-t border-line pt-2 md:gap-[6px]">
        {dist.map((d) => (
          <span key={d.key} className={`min-w-0 flex-1 text-center text-[9px] tabular-nums md:text-[11px] ${Math.abs(d.key) === 11 || d.key === 0 ? "font-[650] text-ink" : "text-ink-3"}`}>
            {d.key % 2 && Math.abs(d.key) < 10 ? <span className="hidden md:inline">{d.label}</span> : (DIST_WORDS[d.key] ? t(DIST_WORDS[d.key]) : d.label)}
          </span>
        ))}
      </div>
    </div>
  );
}
