"use client";

import { useMemo } from "react";
import { BreadthBar, useMood } from "@/components/market/MarketBand";
import { useBoards } from "@/components/market/HeldSectors";
import { ConceptEnds, HeatField, Ladder, MoodTrend, Rotation } from "@/components/market/Panels";
import EnvCard from "@/components/market/EnvCard";
import Spectrum from "@/components/market/Spectrum";
import { Empty, ErrorNote, Page, PageHead, Plate, Readout } from "@/components/ui";
import { useApi, type MarketHistory } from "@/lib/api";
import { pct, plainPct, yi } from "@/lib/format";
import { t } from "@/lib/i18n";
import { indexName } from "@/components/market/indexNames";

/** "11/30 15:02": when a saved copy was taken, shown beside numbers the site could not refresh. */
const savedNote = (at: string | null | undefined) =>
  at ? <span className="text-[12px] tabular-nums text-ink-3">{t("{time} 的数据", { time: `${at.slice(5, 10).replace("-", "/")} ${at.slice(11, 16)}` })}</span> : undefined;

export default function MarketPage() {
  const { data: m, error } = useMood();
  const { data: boards } = useBoards();
  const { data: history } = useApi<MarketHistory>("/api/market/history", 180_000);
  const held = useMemo(() => new Set((boards?.holdings ?? []).map((h) => h.code)), [boards]);
  const L = m?.limits;
  const B = m?.breadth;
  const offline = m && !m.indices.length && !m.distribution.length;

  return (
    <Page>
      <PageHead title={t("市场")}>
        {m && <Readout label={m.trading ? t("盘中") : t("休市")} value={m.day.slice(5).replace("-", "/")} />}
        {m?.turnover ? <Readout label={t("两市成交")} value={yi(m.turnover)} /> : null}
        {B && <Readout label={t("上涨 / 下跌")} value={`${B.up} / ${B.down}`} sub={t("平 {n}", { n: B.flat })} />}
        {L && <Readout label={t("涨停 / 跌停")} value={`${L.zt} / ${L.dt}`} sub={t("炸板 {zb}，封板率 {sr}", { zb: L.zb, sr: plainPct(L.seal_rate) })} />}
      </PageHead>

      {error && <ErrorNote error={error} />}
      {offline && <Empty>{t("大盘数据暂时取不到")}</Empty>}

      {m && !offline && (
        <div className="space-y-14">
          {m.indices.length > 0 && (
            <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
              {m.indices.map((i) => (
                <Readout key={i.code} label={indexName(i.code, i.name)} value={pct(i.pct, 2)} tone={i.pct} size={26} sub={i.price.toFixed(2)} />
              ))}
            </div>
          )}

          <Plate label={t("环境")} help={t("按你自己的环境规则读大盘：任一条件命中，计划卡改用设置页里「环境偏弱时」的上限。只用来提醒，不是买卖建议。每张图右上角的 ⓘ 是它的作用和读法。")}>
            <EnvCard />
          </Plate>

          {m.distribution.length > 0 && (
            <Plate label={t("涨跌分布")} aside={savedNote(m.saved_at)}>
              <Spectrum dist={m.distribution} />
              {B && (
                <div className="mt-6 flex items-center gap-4 text-[12px] tabular-nums">
                  <span style={{ color: "var(--up)" }}>{t("上涨 {n}", { n: B.up })}</span>
                  <BreadthBar {...B} className="h-[8px] flex-1" />
                  <span style={{ color: "var(--down)" }}>{t("下跌 {n}", { n: B.down })}</span>
                </div>
              )}
            </Plate>
          )}

          {history && (
            <Plate label={t("情绪走势")}>
              <MoodTrend history={history} mood={m} />
            </Plate>
          )}

          <Plate label={t("连板梯队")}>
            {L && (L.ladder.length > 0 || L.first_board > 0) ? <Ladder limits={L} held={held} /> : <Empty>{t("涨停数据暂时取不到")}</Empty>}
          </Plate>

          {boards && (
            <Plate label={t("板块热度")} aside={savedNote(boards.saved_at)}>
              {boards.l2.length > 0 ? <HeatField boards={boards} /> : <Empty>{t("板块数据暂时取不到")}</Empty>}
            </Plate>
          )}

          {history && (
            <Plate label={t("板块轮动")} help={t("一级行业每天的涨跌（%），按近 5 日累计排序。")}>
              <Rotation rotation={history.rotation} />
            </Plate>
          )}

          {boards && (
            <Plate label={t("概念板块")} aside={savedNote(boards.saved_at)}>
              {boards.concepts_up.length > 0 || boards.concepts_down.length > 0 ? (
                <ConceptEnds up={boards.concepts_up} down={boards.concepts_down} />
              ) : (
                <Empty>{t("板块数据暂时取不到")}</Empty>
              )}
            </Plate>
          )}
        </div>
      )}
    </Page>
  );
}
