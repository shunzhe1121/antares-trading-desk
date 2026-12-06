"use client";

import { Readout } from "@/components/ui";
import useSWR from "swr";
import { fetcher, type GlobalQuote } from "@/lib/api";
import { pct } from "@/lib/format";
import { t } from "@/lib/i18n";

/** Outside markets in one row: what happened overnight and over the weekend. */
export default function GlobalStrip() {
  // the first answer can come before the site does: while there is nothing, ask again every 10 seconds
  const { data } = useSWR<{ items: GlobalQuote[] }>("/api/intel/global", fetcher, {
    refreshInterval: (latest) => (latest && !latest.items.length ? 10_000 : 60_000),
  });
  const g = data?.items;
  if (!g) return null;
  if (!g.length) return <p className="text-[13px] text-ink-3">{t("外盘暂时取不到")}</p>;
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-5">
      {g.map((q) => (
        <Readout key={q.code} label={q.name} value={q.pct === null ? "—" : pct(q.pct, 2)} tone={q.pct ?? 0} size={22}
          sub={`${q.price}${q.at ? ` · ${q.at.slice(5).replace("-", "/")}` : ""}`} />
      ))}
    </div>
  );
}
