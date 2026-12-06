"use client";

import { Fragment, useMemo, useState } from "react";
import useSWRInfinite from "swr/infinite";
import NewsRules from "@/components/intel/NewsRules";
import { Empty, ErrorNote, Page, PageHead, Plate, Readout, Segmented } from "@/components/ui";
import { fetcher, useApi, type HeatRow, type IntelHeat, type IntelMoves, type IntelNews, type MoveRow, type NewsItem } from "@/lib/api";
import { pct } from "@/lib/format";
import { t } from "@/lib/i18n";

type Days = "1" | "3" | "7";
type Tab = "news" | "mine" | "moves";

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

/** One intraday move: time, share, what happened, change. */
function Move({ m, onTag }: { m: MoveRow; onTag: (name: string) => void }) {
  return (
    <li className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-4 border-t border-line py-3 text-[13px]">
      <span className="text-[12px] tabular-nums text-ink-3">{m.time.slice(0, 5)}</span>
      <span className="min-w-0 truncate">
        <button onClick={() => onTag(m.name)} className={`hover:underline ${m.held ? "font-[700]" : ""}`}>{m.name}</button>
        <span className="ml-2 text-ink-2">{m.label}</span>
      </span>
      <span className="tabular-nums" style={{ color: (m.pct ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{m.pct === null ? "" : pct(m.pct, 2)}</span>
    </li>
  );
}

type Row = { at: string; news?: NewsItem; move?: MoveRow };

/**
 * One timeline, three ways in: all news; everything about your holdings (news that tags them and their
 * intraday moves, in time order); and the whole market's intraday moves. Search works on the news.
 */
function Timeline({ q, setQ }: { q: string; setQ: (v: string) => void }) {
  const [tab, setTab] = useState<Tab>("news");
  const newsTab = tab !== "moves";
  const key = (i: number, prev: IntelNews | null) => {
    if (!newsTab || (prev && !prev.items.length)) return null;
    const p = new URLSearchParams({ q, held: String(tab === "mine") });
    if (i && prev) p.set("before", prev.items[prev.items.length - 1].at);
    return `/api/intel/news?${p}`;
  };
  const { data, error, size, setSize, isValidating } = useSWRInfinite<IntelNews>(key, fetcher, { refreshInterval: 120_000, revalidateFirstPage: true });
  const moves = useApi<IntelMoves>(tab === "news" ? null : `/api/intel/moves?held=${tab === "mine"}`, 60_000, true).data;
  const rows: Row[] = useMemo(() => {
    const news = newsTab ? (data?.flatMap((d) => d.items) ?? []).map((n) => ({ at: n.at, news: n })) : [];
    const mv = tab !== "news" && moves?.day && !q ? moves.items.map((m) => ({ at: `${moves.day} ${m.time.slice(0, 5)}`, move: m })) : [];
    return [...news, ...mv].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }, [data, moves, tab, newsTab, q]);
  const more = newsTab && data && data[data.length - 1].items.length === 60;
  const loaded = newsTab ? !!data : !!moves;
  let lastDay = "";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <Segmented value={tab} onChange={setTab}
          options={[{ value: "news", label: t("快讯") }, { value: "mine", label: t("我的持仓") }, { value: "moves", label: t("全市场异动") }]} />
        {newsTab && (
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("搜索快讯，或点下面的股票、板块")}
            className="min-w-[200px] flex-1 border-b border-line-2 bg-transparent py-1.5 text-[14px] outline-none placeholder:text-ink-3 focus:border-ink" />
        )}
        {newsTab && q && <button onClick={() => setQ("")} className="text-[12px] text-ink-3 hover:text-ink">{t("清除")}</button>}
      </div>
      {error && <ErrorNote error={error} />}
      {loaded && !rows.length && (
        <Empty>{tab === "mine" ? t("最近没有关于你持仓的快讯和异动") : tab === "moves" ? t("今天还没有异动") : q ? t("没有找到") : t("快讯还在下载")}</Empty>
      )}
      {/* its own scroll, so the column beside it stays in view */}
      <ul className="max-h-[1100px] overflow-y-auto pr-2 [&>li:first-child]:border-t-0 [scrollbar-width:thin]">
        {rows.map((r) => {
          const day = r.at.slice(0, 10);
          const head = day !== lastDay;
          lastDay = day;
          return (
            <Fragment key={r.news ? r.news.id : `${r.at}${r.move!.code}${r.move!.kind}`}>
              {head && <li className="pb-1 pt-6 text-[12px] font-[650] tabular-nums text-ink-2">{day.slice(5).replace("-", "/")}</li>}
              {r.news ? <Item n={r.news} onTag={setQ} /> : <Move m={r.move!} onTag={setQ} />}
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

/**
 * 情报: what is being said and what is happening to your holdings, as facts and counts. Market numbers (outside
 * markets, boards and money flow, the dragon-tiger list) live on the market page; nothing here picks anything.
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
  const moves = useApi<IntelMoves>("/api/intel/moves?held=true", 60_000).data;
  const dayAgo = Date.now() - 86_400_000;
  const mineCount = mine && (mine.items.filter((n) => new Date(n.at.replace(" ", "T") + ":00+08:00").getTime() > dayAgo).length + (moves?.items.length ?? 0));
  return (
    <Page>
      <PageHead title={t("情报")}>
        {today && <Readout label={t("24 小时快讯")} value={t("{n} 条", { n: today.items })} />}
        {mineCount !== undefined && <Readout label={t("关于我的持仓")} value={t("{n} 条", { n: mineCount })} sub={t("快讯和今天的异动")} />}
      </PageHead>
      <div className="grid items-start gap-14 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-12">
        <Plate label={t("动态")} help={t("快讯来自东方财富 7×24（取不到时用新浪），每两分钟更新；标出的股票和板块是网站自己标的，你持有的亮起，点标题看全文。「我的持仓」把提到你持仓的快讯和持仓的盘口异动按时间排在一起；「全市场异动」是东方财富的盘口异动（火箭发射、高台跳水、封板开板等），交易时间每分钟更新。")}>
          <div id="news" className="scroll-mt-6">
            <Timeline q={q} setQ={setQ} />
          </div>
        </Plate>
        <div className="space-y-14 lg:sticky lg:top-6">
          <Plate label={t("提及热度")} help={t("一段时间里有多少条快讯提到它，右边是和前一段时间比多了几条，小柱是近 7 天每天的条数。只是计数，不代表好坏。点名字在快讯里搜它。")}>
            <Heat onPick={pick} />
          </Plate>
          <Plate label={t("关注")} help={t("关键词可以是人物（马斯克、鲍威尔）或话题，后面的数是 24 小时 / 7 天里提到的条数，点一下在快讯里搜。快讯里出现它们时会推送，开关和其他提醒一起在提醒页。")}
            aside={<a href="/alerts" className="text-[12px] text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink">{t("推送设置")}</a>}>
            <NewsRules compact onPick={pick} />
          </Plate>
        </div>
      </div>
    </Page>
  );
}
