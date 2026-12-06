"use client";

import { useState } from "react";
import { Empty, Segmented } from "@/components/ui";
import { useApi, type IntelBillboard } from "@/lib/api";
import { flow, pct, plainPct } from "@/lib/format";
import { t } from "@/lib/i18n";

const tone = (v: number | null) => (v === null ? undefined : v >= 0 ? "var(--up)" : "var(--down)");

/** The exchanges' dragon-tiger list: who was listed, why, and the net of the listed seats and of institutions. */
export default function Billboard() {
  const { data } = useApi<IntelBillboard>("/api/intel/billboard", 600_000);
  const [mine, setMine] = useState(false);
  if (!data) return null;
  if (!data.day) return <Empty>{t("龙虎榜暂时取不到")}</Empty>;
  const rows = data.items.filter((r) => !mine || r.held);
  const num = "whitespace-nowrap py-2.5 pl-5 text-right tabular-nums";
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-[12px] tabular-nums text-ink-2">{t("{d} · {n} 只", { d: data.day.slice(5).replace("-", "/"), n: data.items.length })}</span>
        <Segmented value={mine ? "held" : "all"} onChange={(v) => setMine(v === "held")} options={[{ value: "all", label: t("全部") }, { value: "held", label: t("我的持仓") }]} />
      </div>
      {!rows.length && <Empty>{t("你的持仓不在这天的榜上")}</Empty>}
      {rows.length > 0 && (
        <div className="max-h-[560px] overflow-auto [scrollbar-width:thin]">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead className="sticky top-0 bg-black">
              <tr className="text-left text-[12px] text-ink-3">
                <th className="py-2 font-[500]">{t("股票")}</th>
                <th className="whitespace-nowrap py-2 pl-5 text-right font-[500]">{t("涨跌")}</th>
                <th className="whitespace-nowrap py-2 pl-5 text-right font-[500]">{t("换手")}</th>
                <th className="whitespace-nowrap py-2 pl-5 text-right font-[500]">{t("榜上净买")}</th>
                <th className="whitespace-nowrap py-2 pl-5 text-right font-[500]">{t("机构净买")}</th>
                <th className="py-2 pl-8 font-[500]">{t("上榜原因")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code} className="border-t border-line align-top">
                  <td className="whitespace-nowrap py-2.5">
                    <span className={r.held ? "font-[750]" : ""}>{r.name}</span>
                    {r.held && <span className="ml-1.5 rounded bg-ink px-1 text-[10px] font-[750] text-black">{t("持有")}</span>}
                    <span className="ml-2 text-[11px] tabular-nums text-ink-3">{r.code}</span>
                  </td>
                  <td className={num} style={{ color: tone(r.pct) }}>{r.pct === null ? "—" : pct(r.pct, 2)}</td>
                  <td className={`${num} text-ink-2`}>{r.turnover_rate === null ? "—" : plainPct(r.turnover_rate)}</td>
                  <td className={num} style={{ color: tone(r.net) }}>{flow(r.net)}</td>
                  <td className={num} style={{ color: tone(r.org_net) }}>{r.org_net === null ? <span className="text-ink-3">—</span> : flow(r.org_net)}</td>
                  <td className="py-2.5 pl-8 text-[12px] leading-5 text-ink-2">{r.reasons.join("；")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
