"use client";

import { Fragment, useState } from "react";
import useSWRInfinite from "swr/infinite";
import FlowChart from "@/components/intel/FlowChart";
import NewsRules from "@/components/intel/NewsRules";
import { Empty, ErrorNote, Page, PageHead, Plate, Readout, Segmented } from "@/components/ui";
import { fetcher, useApi, type FlowBoard, type GlobalQuote, type HeatRow, type IntelBillboard, type IntelFlows, type IntelHeat, type IntelMoves, type IntelNews, type NewsItem } from "@/lib/api";
import { flow, pct, plainPct } from "@/lib/format";
import { msg, t } from "@/lib/i18n";

type Days = "1" | "3" | "7";
type Level = "l1" | "l2" | "concept";
type Span = "today" | "days5" | "days10";

/** Outside markets in one row: what happened overnight and over the weekend. */
function GlobalStrip() {
  const g = useApi<{ items: GlobalQuote[] }>("/api/intel/global", 60_000).data?.items;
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

/** One news item: time, title, the shares and boards the site tagged (yours lit), body on click. */
function Item({ n, onTag }: { n: NewsItem; onTag: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const mine = n.stocks.some((s) => s.held);
  const body = n.body.replace(/^【.*?】/, "");
  return (
    <li className={`grid grid-cols-[48px_minmax(0,1fr)] gap-x-4 border-t border-line py-4 ${mine ? "relative before:absolute before:-left-3 before:top-5 before:size-1.5 before:rounded-full before:bg-ink before:shadow-[0_0_8px_#F2F2EE]" : ""}`}>
      <span className="pt-0.5 text-[12px] tabular-nums text-ink-3">{n.at.slice(11, 16)}</span>
      <div className="min-w-0">
        <button onClick={() => setOpen(!open)} className={`text-left text-[14px] leading-6 ${mine ? "font-[700]" : "font-[600]"}`}>
          {n.title}
        </button>
        {open && body && <p className="mt-1.5 text-[13px] leading-6 text-ink-2">{body}</p>}
        {(n.stocks.length > 0 || n.boards.length > 0) && (
          <p className="mt-1.5 flex flex-wrap gap-1.5 text-[12px]">
            {n.stocks.map((s) => (
              <button key={s.code} onClick={() => onTag(s.name)}
                className={s.held ? "rounded bg-ink px-1.5 font-[700] text-black" : "rounded border border-line-2 px-1.5 text-ink-2 hover:text-ink"}>
                {s.name}
              </button>
            ))}
            {n.boards.map((b) => (
              <button key={b.code} onClick={() => onTag(b.name)} className="rounded px-1.5 text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink">
                {b.name}
              </button>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}

/** The timeline: newest first, search, only-my-holdings, and "earlier" pages back by time. */
function Timeline({ q, setQ }: { q: string; setQ: (v: string) => void }) {
  const [held, setHeld] = useState(false);
  const key = (i: number, prev: IntelNews | null) => {
    if (prev && !prev.items.length) return null;
    const p = new URLSearchParams({ q, held: String(held) });
    if (i && prev) p.set("before", prev.items[prev.items.length - 1].at);
    return `/api/intel/news?${p}`;
  };
  const { data, error, size, setSize, isValidating } = useSWRInfinite<IntelNews>(key, fetcher, { refreshInterval: 120_000, revalidateFirstPage: true });
  const items = data?.flatMap((d) => d.items) ?? [];
  const more = data && data[data.length - 1].items.length === 60;
  let lastDay = "";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("搜索快讯，或点下面的股票、板块")}
          className="min-w-[200px] flex-1 border-b border-line-2 bg-transparent py-1.5 text-[14px] outline-none placeholder:text-ink-3 focus:border-ink" />
        {q && <button onClick={() => setQ("")} className="text-[12px] text-ink-3 hover:text-ink">{t("清除")}</button>}
        <Segmented value={held ? "held" : "all"} onChange={(v) => setHeld(v === "held")}
          options={[{ value: "all", label: t("全部") }, { value: "held", label: t("我的持仓") }]} />
      </div>
      {error && <ErrorNote error={error} />}
      {data && !items.length && <Empty>{held ? t("最近没有快讯提到你的持仓") : q ? t("没有找到") : t("快讯还在下载")}</Empty>}
      {/* its own scroll, so the board flows below stay one screen away */}
      <ul className="max-h-[1040px] overflow-y-auto pr-2 [&>li:first-child]:border-t-0 [scrollbar-width:thin]">
        {items.map((n) => {
          const day = n.at.slice(0, 10);
          const head = day !== lastDay;
          lastDay = day;
          return (
            <Fragment key={n.id}>
              {head && <li className="pb-1 pt-6 text-[12px] font-[650] tabular-nums text-ink-2">{day.slice(5).replace("-", "/")}</li>}
              <Item n={n} onTag={setQ} />
            </Fragment>
          );
        })}
        {more && (
          <li className="border-t border-line py-4">
            <button onClick={() => setSize(size + 1)} disabled={isValidating} className="w-full text-[13px] text-ink-2 hover:text-ink">
              {isValidating ? t("加载中…") : t("更早的")}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Seven small bars: mentions per day, oldest first. */
function Trend({ daily }: { daily: number[] }) {
  const top = Math.max(1, ...daily);
  return (
    <span className="flex h-4 items-end gap-[2px]" aria-hidden>
      {daily.slice(-7).map((v, i, a) => (
        <span key={i} className={i === a.length - 1 ? "w-[4px] bg-ink" : "w-[4px] bg-ink/35"} style={{ height: `${Math.max(8, (v / top) * 100)}%` }} />
      ))}
    </span>
  );
}

/** Shares and boards by how many news items mentioned them; a click searches the timeline for them. */
function Heat({ onPick }: { onPick: (name: string) => void }) {
  const [days, setDays] = useState<Days>("1");
  const [kind, setKind] = useState<"stocks" | "boards">("stocks");
  const { data } = useApi<IntelHeat>(`/api/intel/heat?days=${days}`, 120_000, true);
  const rows: HeatRow[] = data?.[kind] ?? [];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented value={kind} onChange={setKind} options={[{ value: "stocks", label: t("个股") }, { value: "boards", label: t("板块") }]} />
        <Segmented value={days} onChange={setDays} options={[{ value: "1", label: t("24 小时") }, { value: "3", label: t("3 天") }, { value: "7", label: t("7 天") }]} />
      </div>
      {data && <p className="mb-2 text-[12px] text-ink-3">{t("{n} 条快讯", { n: data.items })}</p>}
      {data && !rows.length && <Empty>{t("还没有被提到的")}</Empty>}
      <ol>
        {rows.map((r, i) => {
          const d = r.count - r.previous;
          return (
            <li key={r.code} className="grid grid-cols-[22px_minmax(0,1fr)_auto_44px_40px] items-center gap-3 border-t border-line py-2.5 text-[13px] first:border-t-0">
              <span className="tabular-nums text-ink-3">{i + 1}</span>
              <button onClick={() => onPick(r.name)} className={`truncate text-left hover:underline ${r.held ? "font-[750]" : ""}`}>
                {r.name}
                {r.held && <span className="ml-1.5 rounded bg-ink px-1 text-[10px] font-[750] text-black">{t("持有")}</span>}
              </button>
              <Trend daily={r.daily} />
              <span className="text-right font-[650] tabular-nums">{r.count}</span>
              <span className="text-right text-[12px] tabular-nums text-ink-3">{d > 0 ? `+${d}` : d < 0 ? `${d}` : "—"}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Today's intraday moves: your holdings by default, or the whole market. */
function Moves({ onPick }: { onPick: (name: string) => void }) {
  const [held, setHeld] = useState(true);
  const { data } = useApi<IntelMoves>(`/api/intel/moves?held=${held}`, 60_000, true);
  const rows = data?.items ?? [];
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <Segmented value={held ? "held" : "all"} onChange={(v) => setHeld(v === "held")} options={[{ value: "held", label: t("我的持仓") }, { value: "all", label: t("全市场") }]} />
        {data?.day && <span className="text-[12px] tabular-nums text-ink-3">{data.day.slice(5).replace("-", "/")}</span>}
      </div>
      {data && !rows.length && <Empty>{held ? t("今天你的持仓还没有异动") : t("今天还没有异动")}</Empty>}
      <ol className="max-h-[420px] overflow-y-auto pr-1 [scrollbar-width:thin]">
        {rows.map((m) => (
          <li key={`${m.time}${m.code}${m.kind}`} className="grid grid-cols-[52px_minmax(0,1fr)_auto_60px] items-center gap-3 border-t border-line py-2 text-[13px] first:border-t-0">
            <span className="tabular-nums text-ink-3">{m.time.slice(0, 5)}</span>
            <button onClick={() => onPick(m.name)} className={`truncate text-left hover:underline ${m.held ? "font-[700]" : ""}`}>{m.name}</button>
            <span className="text-ink-2">{m.label}</span>
            <span className="text-right tabular-nums" style={{ color: (m.pct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{m.pct === null ? "" : pct(m.pct, 2)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The exchanges' dragon-tiger list: who was listed, why, and the net of the listed seats and of institutions. */
function Billboard({ onPick }: { onPick: (name: string) => void }) {
  const { data } = useApi<IntelBillboard>("/api/intel/billboard", 600_000);
  const [mine, setMine] = useState(false);
  if (!data) return null;
  if (!data.day) return <Empty>{t("龙虎榜暂时取不到")}</Empty>;
  const rows = data.items.filter((r) => !mine || r.held);
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-[12px] tabular-nums text-ink-2">{t("{d} · {n} 只", { d: data.day.slice(5).replace("-", "/"), n: data.items.length })}</span>
        <Segmented value={mine ? "held" : "all"} onChange={(v) => setMine(v === "held")} options={[{ value: "all", label: t("全部") }, { value: "held", label: t("我的持仓") }]} />
      </div>
      {!rows.length && <Empty>{t("你的持仓不在今天的榜上")}</Empty>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead>
            <tr className="text-left text-[12px] text-ink-3">
              <th className="py-2 font-[500]">{t("股票")}</th>
              <th className="py-2 text-right font-[500]">{t("涨跌")}</th>
              <th className="py-2 text-right font-[500]">{t("换手")}</th>
              <th className="py-2 text-right font-[500]">{t("榜上净买")}</th>
              <th className="py-2 text-right font-[500]">{t("机构净买")}</th>
              <th className="py-2 pl-6 font-[500]">{t("上榜原因")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className="border-t border-line align-top">
                <td className="py-2.5">
                  <button onClick={() => onPick(r.name)} className={`hover:underline ${r.held ? "font-[750]" : ""}`}>{r.name}</button>
                  {r.held && <span className="ml-1.5 rounded bg-ink px-1 text-[10px] font-[750] text-black">{t("持有")}</span>}
                  <span className="ml-2 text-[11px] tabular-nums text-ink-3">{r.code}</span>
                </td>
                <td className="py-2.5 text-right tabular-nums" style={{ color: (r.pct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{r.pct === null ? "—" : pct(r.pct, 2)}</td>
                <td className="py-2.5 text-right tabular-nums text-ink-2">{r.turnover_rate === null ? "—" : plainPct(r.turnover_rate)}</td>
                <td className="py-2.5 text-right tabular-nums" style={{ color: (r.net ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{flow(r.net)}</td>
                <td className="py-2.5 text-right tabular-nums" style={{ color: r.org_net === null ? undefined : r.org_net >= 0 ? "var(--up)" : "var(--down)" }}>
                  {r.org_net === null ? <span className="text-ink-3">—</span> : flow(r.org_net)}
                </td>
                <td className="py-2.5 pl-6 text-[12px] leading-5 text-ink-2">{r.reasons.join("；")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const LEVELS: { value: Level; label: string }[] = [
  { value: "l2", label: msg("二级行业") },
  { value: "l1", label: msg("一级行业") },
  { value: "concept", label: msg("概念") },
];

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

/** Where money went by board: today's minute curves for both ends, and top-ten lists over 1 / 5 / 10 days. */
function Flows() {
  const [level, setLevel] = useState<Level>("l2");
  const [span, setSpan] = useState<Span>("today");
  const { data, error } = useApi<IntelFlows>(`/api/intel/flows?level=${level}`, 180_000, true);
  const key = ({ today: "inflow", days5: "inflow5", days10: "inflow10" } as const)[span];
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented value={level} onChange={setLevel} options={LEVELS.map((l) => ({ value: l.value, label: t(l.label) }))} />
      </div>
      {error && <ErrorNote error={error} />}
      {data && <FlowChart curves={data.curves} />}
      {data && (
        <div className="mt-8">
          <Segmented value={span} onChange={setSpan} options={[{ value: "today", label: t("今天") }, { value: "days5", label: t("5 天") }, { value: "days10", label: t("10 天") }]} />
          <div className="mt-4 grid gap-x-12 gap-y-8 md:grid-cols-2">
            <FlowList title={t("净流入前 10")} rows={data[span].in} k={key} />
            <FlowList title={t("净流出前 10")} rows={data[span].out} k={key} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 情报: what the market reported and where money went, as facts and counts. Your holdings are lit wherever they
 * come up; nothing here picks anything to buy.
 */
export default function IntelPage() {
  const [q, setQ] = useState("");
  // a name picked anywhere on the page searches the news and brings it into view
  const pick = (name: string) => {
    setQ(name);
    document.getElementById("news")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const today = useApi<IntelHeat>("/api/intel/heat?days=1", 120_000).data;
  const mine = useApi<IntelNews>("/api/intel/news?held=true", 120_000).data;
  const todayCount = mine?.items.filter((n) => Date.now() - new Date(n.at.replace(" ", "T") + ":00+08:00").getTime() < 86_400_000).length;
  return (
    <Page>
      <PageHead title={t("情报")}>
        {today && <Readout label={t("24 小时快讯")} value={t("{n} 条", { n: today.items })} />}
        {todayCount !== undefined && <Readout label={t("提到我的持仓")} value={t("{n} 条", { n: todayCount })} />}
      </PageHead>
      <div className="space-y-14">
        <Plate label={t("外盘")} help={t("美股、港股、A50 期指、原油、黄金、离岸人民币、日韩股市。休市时显示最后一个价格和它的时间（北京时间）。")}>
          <GlobalStrip />
        </Plate>
        <div className="grid items-start gap-14 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-12">
          <Plate label={t("快讯")} help={t("东方财富 7×24 快讯，每两分钟更新；取不到时用新浪。标出的股票和板块是网站自己标的，你持有的亮起。点标题看全文。")}>
            <div id="news" className="scroll-mt-6">
              <Timeline q={q} setQ={setQ} />
            </div>
          </Plate>
          <div className="space-y-14">
            <Plate label={t("提及热度")} help={t("一段时间里有多少条快讯提到它，右边是和前一段时间比多了几条，小柱是近 7 天每天的条数。只是计数，不代表好坏。点名字在快讯里搜它。")}>
              <Heat onPick={setQ} />
            </Plate>
            <Plate label={t("盘口异动")} help={t("东方财富的盘口异动：火箭发射、高台跳水、加速下跌、快速反弹、大笔买卖、封板开板。每分钟更新，只在交易时间。")}>
              <Moves onPick={pick} />
            </Plate>
            <Plate label={t("快讯和异动提醒")} help={t("新快讯里出现你设的关键词或人物、提到你持有的股票，或者你持有的股票出现急涨急跌、封板开板时推送。快讯每两分钟看一次、异动每分钟看一次，同一批合成一条。点关键词在快讯里搜，右边的数是 24 小时 / 7 天里提到的条数。")}>
              <NewsRules compact onPick={pick} />
            </Plate>
          </div>
        </div>
        <Plate label={t("板块资金")} help={t("主力净流入（东方财富口径：大单加超大单的买入减卖出）。曲线是今天流入和流出最多的各 6 个板块，鼠标移上去看那一分钟的数；下面是今天、近 5 天、近 10 天的累计排名。你持有的板块加粗（二级行业才能对上）。")}>
          <Flows />
        </Plate>
        <Plate label={t("龙虎榜")} help={t("交易所每天收盘后公布的龙虎榜（傍晚出齐）。榜上净买是上榜席位买入减卖出，机构净买是其中机构专用席位的部分。只是公开的成交记录，不代表后面会怎么走。")}>
          <Billboard onPick={pick} />
        </Plate>
      </div>
    </Page>
  );
}
