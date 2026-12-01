"use client";

import { useState } from "react";
import { Help, Segmented } from "@/components/ui";
import { useApi, type MarketEnv, type Pt } from "@/lib/api";
import { plainPct, yi } from "@/lib/format";
import { msg, t } from "@/lib/i18n";

type Range = "1y" | "3y";
const DAYS: Record<Range, number> = { "1y": 250, "3y": 760 };

const TIER = { weak: msg("偏弱"), neutral: msg("中性"), strong: msg("偏强") } as const;
const CONDITION: Record<string, string> = {
  cyb_below_ma60: msg("创业板指在 60 日均线下"),
  margin_falling: msg("两融余额持续下降"),
};

const signed = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`);

/** Lines on a shared scale, drawn as light: the main series solid, a reference (moving average) dashed. */
function Lines({ main, guide, height, zero = false }: { main: Pt[]; guide?: Pt[]; height: number; zero?: boolean }) {
  if (main.length < 2) return <div style={{ height }} className="grid place-items-center text-[12px] text-ink-3">{t("积累中")}</div>;
  const from = main[0][0];
  const r = (guide ?? []).filter((p) => p[0] >= from);
  const all = [...main, ...r].map((p) => p[1]);
  let lo = Math.min(...all, ...(zero ? [0] : []));
  let hi = Math.max(...all, ...(zero ? [0] : []));
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad;
  hi += pad;
  const W = 600;
  const idx = new Map(main.map((p, i) => [p[0], i]));
  const x = (i: number) => (i / (main.length - 1)) * W;
  const y = (v: number) => ((hi - v) / (hi - lo)) * height;
  const path = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"}${x(idx.get(p[0]) ?? 0).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const last = main[main.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }}>
      {zero && lo < 0 && hi > 0 && <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="rgba(242,242,238,.18)" vectorEffect="non-scaling-stroke" />}
      {r.length > 1 && <path d={path(r)} fill="none" stroke="rgba(242,242,238,.42)" strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      <path d={path(main)} fill="none" stroke="#F2F2EE" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      <circle cx={x(main.length - 1)} cy={y(last[1])} r={3} fill="#F2F2EE" style={{ filter: "drop-shadow(0 0 4px #F2F2EE)" }} />
    </svg>
  );
}

/** One reading: name and ⓘ (what it is for and how to read it) on top, the number, then the chart. */
function Chart({ title, help, value, sub, main, refLine, height, zero, big = false }: {
  title: string;
  help: string;
  value: string;
  sub?: string;
  main: Pt[];
  refLine?: Pt[];
  height: number;
  zero?: boolean;
  big?: boolean;
}) {
  return (
    <div className="min-w-0 border-t border-line pt-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] text-ink-2">{title}</p>
        <Help align="right">{help}</Help>
      </div>
      <p className="readout mt-1.5" style={{ fontSize: big ? 28 : 20 }}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[12px] tabular-nums text-ink-3">{sub}</p>}
      <div className="mt-3">
        <Lines main={main} guide={refLine} height={height} zero={zero} />
      </div>
    </div>
  );
}

/** Relative strength as an index: ChiNext / CSI 300, set to 100 at the start of the range. */
const rebased = (pts: Pt[]): Pt[] => (pts.length ? pts.map(([d, v]) => [d, (v / pts[0][1]) * 100]) : []);

/**
 * The market environment, read by the user's own environment rule (rule 4 in the archive): whether its conditions are met today and the caps
 * that gives, from the settings page. The other readings are context and do not move the caps. Only reminds.
 */
export default function EnvCard() {
  const { data: e } = useApi<MarketEnv>("/api/market/env", 600_000);
  const [range, setRange] = useState<Range>("1y");
  if (!e) return null;
  if (!e.as_of) return <p className="text-[13px] text-ink-3">{t("环境数据还在下载")}</p>;
  const n = DAYS[range];
  const cut = (pts: Pt[]) => pts.slice(-n);
  const cyb = cut(e.cyb.series);
  const hs = cut(e.hs300.series);
  const caps = e.caps.total !== null
    ? t("按你的环境规则：单只不超过 {s}，总仓位不超过 {t}", { s: plainPct(e.caps.single), t: plainPct(e.caps.total) })
    : t("按你的环境规则：单只不超过 {s}", { s: plainPct(e.caps.single) });

  return (
    <div>
      {/* conclusion strip: rule 4's conditions, lit when met, and the caps they give */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line pb-5">
        <span className={e.weak ? "bg-ink px-2.5 py-1 text-[13px] font-[750] text-black shadow-[0_0_18px_rgba(242,242,238,.45)]" : "border border-line-2 px-2.5 py-1 text-[13px] font-[650]"}>
          {t("环境{tier}", { tier: t(TIER[e.tier]) })}
        </span>
        {e.conditions.map((c) => (
          <span key={c.key} className={`flex items-center gap-2 text-[13px] ${c.hit ? "font-[650] text-ink" : "text-ink-3"}`}>
            <span className={`size-2 rounded-full ${c.hit ? "bg-ink shadow-[0_0_8px_#F2F2EE]" : "border border-line-2"}`} />
            {t(CONDITION[c.key])}
            {!c.known && <span className="text-ink-3">{t("（数据不够）")}</span>}
          </span>
        ))}
        <span className="text-[13px] font-[650] lg:ml-auto">{caps}</span>
        <Segmented value={range} onChange={setRange} options={[{ value: "1y", label: t("1 年") }, { value: "3y", label: t("3 年") }]} />
      </div>

      {/* rule 4's two readings large, the context four small */}
      <div className="mt-2 grid gap-x-10 gap-y-2 lg:grid-cols-2">
        <Chart
          big
          title={t("创业板指 · 60 日均线")}
          help={t("环境规则的条件之一。实线是创业板指收盘，虚线是 60 个交易日的平均。收盘在虚线下面，说明中期趋势转弱，计划卡就改用弱势上限。")}
          value={e.cyb.now ? e.cyb.now.toFixed(0) : "—"}
          sub={e.cyb.now && e.cyb.ma ? t("比均线 {p}", { p: signed(e.cyb.now / e.cyb.ma - 1) }) : undefined}
          main={cyb}
          refLine={e.cyb.ma_series}
          height={150}
        />
        <Chart
          big
          title={t("两融余额")}
          help={t("环境规则的条件之一。全市场融资余额，反映借钱炒股的资金在进还是在出。近 5 日和近 20 日都在减少，算持续下降。数据由交易所次日公布，所以晚一天。")}
          value={yi(e.margin.now)}
          sub={t("5 日 {a} · 20 日 {b}", { a: signed(e.margin.change5), b: signed(e.margin.change20) })}
          main={cut(e.margin.series)}
          height={150}
        />
      </div>
      <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
        <Chart
          title={t("股债性价比")}
          help={t("沪深300 的盈利收益率（1 ÷ 市盈率）减去 10 年期国债收益率，单位是百分点。越高说明股票相对债券越便宜。分位是当前值在近 5 年里的位置。只作参考，不影响上限。")}
          value={e.spread.now !== null ? t("{v} 点", { v: e.spread.now.toFixed(2) }) : "—"}
          sub={e.spread.percentile !== null ? t("近 5 年 {p} 分位 · 市盈率 {pe} · 国债 {y}%", { p: plainPct(e.spread.percentile), pe: e.spread.pe?.toFixed(1) ?? "—", y: e.spread.y10?.toFixed(2) ?? "—" }) : undefined}
          main={cut(e.spread.series)}
          height={70}
        />
        <Chart
          title={t("沪深300 · 120 日均线")}
          help={t("大盘股的长期趋势：实线是沪深300 收盘，虚线是 120 个交易日的平均。只作参考，不影响上限。")}
          value={e.hs300.now ? e.hs300.now.toFixed(0) : "—"}
          sub={e.hs300.now && e.hs300.ma ? t("比均线 {p}", { p: signed(e.hs300.now / e.hs300.ma - 1) }) : undefined}
          main={hs}
          refLine={e.hs300.ma_series}
          height={70}
        />
        <Chart
          title={t("创业板 / 沪深300")}
          help={t("创业板指除以沪深300，区间起点记作 100。往上走是成长股强于大盘股，往下走是资金躲进大盘股。只作参考，不影响上限。")}
          value={signed(e.relative.change20)}
          sub={t("近 20 个交易日")}
          main={rebased(cut(e.relative.series))}
          height={70}
        />
        <Chart
          title={t("情绪温度")}
          help={t("0 到 100，由每天的上涨家数占比、涨停对跌停、封板率、最高连板合成，越高越热。成交额和它近 20 天的平均比，大于 1 是放量。从开始记录那天起积累。只作参考，不影响上限。")}
          value={e.temperature.now !== null ? e.temperature.now.toFixed(0) : "—"}
          sub={e.turnover.ratio20 !== null ? t("成交 {v} · 20 日均的 {r} 倍", { v: yi(e.turnover.now), r: e.turnover.ratio20.toFixed(2) }) : undefined}
          main={cut(e.temperature.series)}
          height={70}
        />
        <Chart
          title={t("全市场估值")}
          help={t("中证全指（几乎全部 A 股）的市盈率，分位是它在近 5 年里的位置。沪深300 只看大盘股，这张看整个市场贵不贵。只作参考，不影响上限。")}
          value={e.valuation.now !== null ? t("{v} 倍", { v: e.valuation.now.toFixed(1) }) : "—"}
          sub={e.valuation.percentile !== null ? t("近 5 年 {p} 分位", { p: plainPct(e.valuation.percentile) }) : undefined}
          main={cut(e.valuation.series)}
          height={70}
        />
        <Chart
          title={t("融资拥挤度")}
          help={t("融资余额占流通市值的比例：借来的钱在市场里占多大。分位是它在近 1 年里的位置，越高越拥挤，下跌时被动卖出的压力越大。只作参考，不影响上限。")}
          value={e.crowding.now !== null ? `${e.crowding.now.toFixed(2)}%` : "—"}
          sub={e.crowding.percentile !== null ? t("近 1 年 {p} 分位", { p: plainPct(e.crowding.percentile) }) : undefined}
          main={cut(e.crowding.series)}
          height={70}
        />
        <Chart
          title={t("中美 10 年利差")}
          help={t("中国 10 年期国债收益率减美国的，单位是百分点。越往下，人民币资产的利息相对越低，外资流出和汇率的压力通常越大。只作参考，不影响上限。")}
          value={e.rate_gap.now !== null ? t("{v} 点", { v: e.rate_gap.now.toFixed(2) }) : "—"}
          sub={e.rate_gap.cn !== null && e.rate_gap.us !== null ? t("中国 {c}% · 美国 {u}%", { c: e.rate_gap.cn.toFixed(2), u: e.rate_gap.us.toFixed(2) }) : undefined}
          main={cut(e.rate_gap.series)}
          height={70}
        />
        <Chart
          title={t("全市场换手率")}
          help={t("每天全 A 股成交额占流通市值的比例，反映交易热度。分位是它在近 5 年里的位置：很高说明交投过热，很低说明冷清。只作参考，不影响上限。")}
          value={e.turnover_rate.now !== null ? `${e.turnover_rate.now.toFixed(2)}%` : "—"}
          sub={e.turnover_rate.percentile !== null ? t("近 5 年 {p} 分位", { p: plainPct(e.turnover_rate.percentile) }) : undefined}
          main={cut(e.turnover_rate.series)}
          height={70}
        />
      </div>
    </div>
  );
}
