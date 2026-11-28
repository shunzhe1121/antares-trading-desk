"use client";

/* Home panel: the sector each holding belongs to, how that sector is doing today and where it ranks, so
   you can tell whether a holding moves with its sector or on its own. Then the day's strongest and
   weakest sectors. */
import { useMemo } from "react";
import { useApi, type MarketBoards } from "@/lib/api";
import { pct } from "@/lib/format";
import { t } from "@/lib/i18n";

const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

export function useBoards() {
  return useApi<MarketBoards>("/api/market/boards", 60_000);
}

export default function HeldSectors({ onPick }: { onPick?: (code: string) => void }) {
  const { data } = useBoards();
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; pct: number | null; rank: number | null; of: number | null; stocks: MarketBoards["holdings"] }>();
    for (const h of data?.holdings ?? []) {
      const key = h.industry ?? t("没有行业分类（基金等）");
      const g = m.get(key) ?? { name: key, pct: h.board?.pct ?? null, rank: h.board?.rank ?? null, of: h.board?.of ?? null, stocks: [] };
      g.stocks.push(h);
      m.set(key, g);
    }
    return [...m.values()];
  }, [data]);
  const ranked = useMemo(() => [...(data?.l2 ?? [])].sort((a, b) => b.pct - a.pct), [data]);

  if (!data) return <p className="px-4 text-[12px] text-ink-3">{t("读取板块…")}</p>;
  if (!data.l2.length) return <p className="px-4 text-[12px] text-ink-3">{t("板块行情暂时取不到")}</p>;
  return (
    <div className="flex h-full flex-col overflow-y-auto px-4 pb-4 text-[12px]">
      <ul>
        {groups.map((g) => (
          <li key={g.name} className="border-b border-line py-2 last:border-0">
            <p className="flex items-baseline gap-2">
              <span className="min-w-0 truncate font-[650] text-ink">{g.name}</span>
              <span className="font-[650] tabular-nums" style={{ color: tint(g.pct) }}>
                {pct(g.pct, 2)}
              </span>
              {g.rank && <span className="ml-auto shrink-0 tabular-nums text-ink-3">{t("第 {r} / {n}", { r: g.rank, n: g.of ?? "—" })}</span>}
            </p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
              {g.stocks.map((s) => (
                <button key={s.code} onClick={() => onPick?.(s.code)} className="tabular-nums text-ink-2 hover:text-ink">
                  {s.name} <span style={{ color: tint(s.pct) }}>{pct(s.pct, 1)}</span>
                </button>
              ))}
            </p>
          </li>
        ))}
        {!groups.length && <li className="py-2 text-ink-3">{t("现在没有持仓。")}</li>}
      </ul>
      <div className="mt-auto grid grid-cols-2 gap-4 border-t border-line pt-3">
        {[
          { label: t("今天最强"), list: ranked.slice(0, 4) },
          { label: t("今天最弱"), list: ranked.slice(-4).reverse() },
        ].map((c) => (
          <div key={c.label}>
            <p className="mb-1 text-[11px] text-ink-3">{c.label}</p>
            {c.list.map((b) => (
              <p key={b.code} className="flex justify-between gap-2 tabular-nums">
                <span className="truncate text-ink-2">{b.name}</span>
                <span style={{ color: tint(b.pct) }}>{pct(b.pct, 1)}</span>
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
