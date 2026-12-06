"use client";

import { useState } from "react";
import FlowChart from "@/components/market/FlowChart";
import { ConceptEnds, HeatField, Rotation } from "@/components/market/Panels";
import { Empty, ErrorNote, Segmented } from "@/components/ui";
import { useApi, type FlowBoard, type IntelFlows, type MarketBoards, type MarketHistory } from "@/lib/api";
import { flow } from "@/lib/format";
import { t } from "@/lib/i18n";

type View = "pct" | "flow" | "rotation";
type Level = "l2" | "l1" | "concept";
type Span = "today" | "days5" | "days10";

function FlowList({ title, rows, k }: { title: string; rows: FlowBoard[]; k: "inflow" | "inflow5" | "inflow10" }) {
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-2">{title}</p>
      <ol>
        {rows.map((b, i) => (
          <li key={b.code} className="grid grid-cols-[22px_minmax(0,1fr)_auto] gap-3 border-t border-line py-2 text-[13px] first:border-t-0">
            <span className="tabular-nums text-ink-3">{i + 1}</span>
            <span className={`truncate ${b.held ? "font-[750]" : ""}`}>
              {b.name}
              {b.held && <span className="ml-1.5 rounded bg-ink px-1 text-[10px] font-[750] text-black">{t("持有")}</span>}
            </span>
            <span className="tabular-nums" style={{ color: (b[k] ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{flow(b[k])}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
/** Where money went: today's minute curves for both ends, and top-ten lists over 1 / 5 / 10 days. */
function BoardFlows({ level }: { level: Level }) {
  const [span, setSpan] = useState<Span>("today");
  const { data, error } = useApi<IntelFlows>(`/api/intel/flows?level=${level}`, 180_000, true);
  const key = ({ today: "inflow", days5: "inflow5", days10: "inflow10" } as const)[span];
  if (error) return <ErrorNote error={error} />;
  if (!data) return null;
  return (
    <div>
      <FlowChart curves={data.curves} />
      <div className="mt-8">
        <Segmented value={span} onChange={setSpan} options={[{ value: "today", label: t("今天") }, { value: "days5", label: t("5 天") }, { value: "days10", label: t("10 天") }]} />
        <div className="mt-4 grid gap-x-12 gap-y-8 md:grid-cols-2">
          <FlowList title={t("净流入前 10")} rows={data[span].in} k={key} />
          <FlowList title={t("净流出前 10")} rows={data[span].out} k={key} />
        </div>
      </div>
    </div>
  );
}

/**
 * Boards, one section with three lenses: today's change (tiles; the concept level shows both ends), where the
 * main-force money went (curves and 1 / 5 / 10-day totals), and the recent rotation of first-level industries.
 * Boards holding your shares are marked in every lens.
 */
export default function Boards({ boards, history }: { boards: MarketBoards; history?: MarketHistory }) {
  const [view, setView] = useState<View>("pct");
  const [level, setLevel] = useState<Level>("l2");
  const levels = [
    { value: "l2" as const, label: t("二级行业 {n}", { n: boards.l2.length }) },
    ...(boards.l1.length ? [{ value: "l1" as const, label: t("一级行业 {n}", { n: boards.l1.length }) }] : []),
    { value: "concept" as const, label: t("概念") },
  ];
  const shown = level === "l1" && !boards.l1.length ? "l2" : level;
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented value={view} onChange={setView}
          options={[{ value: "pct", label: t("今日涨跌") }, { value: "flow", label: t("资金流向") }, { value: "rotation", label: t("近期轮动") }]} />
        {view !== "rotation" ? <Segmented value={shown} onChange={setLevel} options={levels} /> : <span className="text-[12px] text-ink-3">{t("一级行业，按近 5 日累计排序")}</span>}
      </div>
      {view === "pct" &&
        (shown === "concept" ? (
          boards.concepts_up.length || boards.concepts_down.length ? <ConceptEnds up={boards.concepts_up} down={boards.concepts_down} /> : <Empty>{t("板块数据暂时取不到")}</Empty>
        ) : boards.l2.length ? (
          <HeatField boards={boards} level={shown} />
        ) : (
          <Empty>{t("板块数据暂时取不到")}</Empty>
        ))}
      {view === "flow" && <BoardFlows level={shown} />}
      {view === "rotation" && (history ? <Rotation rotation={history.rotation} /> : null)}
    </div>
  );
}
