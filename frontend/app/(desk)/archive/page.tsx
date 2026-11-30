"use client";

import clsx from "clsx";
import { ArrowDown, ArrowUp, ChevronDown, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import StarTrails from "@/components/archive/StarTrails";
import StockTrace from "@/components/archive/StockTrace";
import { Empty, ErrorNote, Page, PageHead, Readout, Segmented } from "@/components/ui";
import { useApi, type Archive, type ArchiveDetail, type ArchiveRound, type ArchiveStock } from "@/lib/api";
import { money, pct, plainPct, todayCn, wan } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { HABIT_TAGS, type HabitTag, tagKey, tagLabel } from "@/lib/tags";

type View = "rounds" | "stocks";
type Outcome = "all" | "win" | "loss" | "open";
type Dir = "desc" | "asc";

/** Sort keys for each view; the first is the default (newest first). Labels are translation keys. */
const ROUND_SORTS = [
  { value: "opened", label: msg("日期"), get: (r: ArchiveRound) => r.opened },
  { value: "pnl", label: msg("盈亏"), get: (r: ArchiveRound) => r.pnl },
  { value: "ret", label: msg("收益率"), get: (r: ArchiveRound) => r.ret ?? 0 },
  { value: "hold", label: msg("持有天数"), get: (r: ArchiveRound) => r.hold_days },
  { value: "cost", label: msg("投入"), get: (r: ArchiveRound) => r.peak_cost },
] as const;
const STOCK_SORTS = [
  { value: "last", label: msg("日期"), get: (s: ArchiveStock) => s.last },
  { value: "pnl", label: msg("盈亏"), get: (s: ArchiveStock) => s.pnl },
  { value: "rounds", label: msg("轮数"), get: (s: ArchiveStock) => s.rounds },
  { value: "winrate", label: msg("胜率"), get: (s: ArchiveStock) => s.wins / Math.max(1, s.rounds) },
] as const;

function sortBy<T>(list: T[], get: (x: T) => string | number, dir: Dir) {
  const k = dir === "desc" ? -1 : 1;
  return [...list].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    return (x < y ? -1 : x > y ? 1 : 0) * k;
  });
}

const PAGE = 60;
const tint = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");
const dot = (d: string) => d.replaceAll("-", ".");

/** "2024.03.02 – 05.10" when both ends are in one year, the full dates otherwise. */
function span(opened: string, closed: string | null) {
  if (!closed) return t("{d} 起，持有中", { d: dot(opened) });
  return opened.slice(0, 4) === closed.slice(0, 4) ? `${dot(opened)} – ${dot(closed.slice(5))}` : `${dot(opened)} – ${dot(closed)}`;
}

function Tag({ children, solid = false }: { children: ReactNode; solid?: boolean }) {
  return <span className={clsx("shrink-0 rounded-full px-2 py-px text-[11px] font-[650]", solid ? "bg-ink text-black" : "border border-line-2 text-ink-2")}>{children}</span>;
}

export default function ArchivePage() {
  return (
    <Suspense>
      <ArchiveDesk />
    </Suspense>
  );
}

function ArchiveDesk() {
  const { data, error } = useApi<Archive>("/api/archive");
  const params = useSearchParams();
  const [view, setView] = useState<View>("rounds");
  const [outcome, setOutcome] = useState<Outcome>("all");
  const [year, setYear] = useState("all");
  const [habit, setHabit] = useState<HabitTag | null>(null);
  const [q, setQ] = useState("");
  const [hot, setHot] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [sort, setSort] = useState<{ key: string; dir: Dir }>({ key: "opened", dir: "desc" });
  const sorts = view === "rounds" ? ROUND_SORTS : STOCK_SORTS;
  const sortKey = sorts.some((o) => o.value === sort.key) ? sort.key : sorts[0].value;
  const chooseSort = (key: string) => {
    // a second click on the active key flips the direction
    setSort((s) => (key === sortKey ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }));
    setLimit(PAGE);
  };
  const rows = useRef(new Map<string, HTMLElement>());
  const today = todayCn();

  const years = useMemo(() => {
    if (!data?.summary.since) return [];
    const out: string[] = [];
    for (let y = Number(data.summary.since.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) out.push(String(y));
    return out;
  }, [data, today]);

  const needle = q.trim().toLowerCase();
  const inYear = (from: string, to: string | null) => year === "all" || (from.slice(0, 4) <= year && (to ?? today).slice(0, 4) >= year);
  const named = (name: string, code: string) => !needle || name.toLowerCase().includes(needle) || code.includes(needle);

  const rounds = useMemo(
    () =>
      (data?.rounds ?? []).filter((r) => {
        if (outcome === "win" && !(r.closed && r.pnl > 0)) return false;
        if (outcome === "loss" && !(r.closed && r.pnl <= 0)) return false;
        if (outcome === "open" && r.closed) return false;
        if (habit && !r.tags[habit]) return false;
        return inYear(r.opened, r.closed) && named(r.name, r.code);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, outcome, year, habit, needle],
  );
  const roundsSorted = useMemo(() => {
    const o = ROUND_SORTS.find((x) => x.value === sortKey) ?? ROUND_SORTS[0];
    return sortBy(rounds, o.get, sort.dir);
  }, [rounds, sortKey, sort.dir]);
  const habitCodes = useMemo(() => new Set((data?.rounds ?? []).filter((r) => habit && r.tags[habit]).map((r) => r.code)), [data, habit]);
  const stocks = useMemo(
    () =>
      (data?.stocks ?? []).filter((s) => {
        if (outcome === "win" && !(s.pnl > 0)) return false;
        if (outcome === "loss" && !(s.pnl < 0)) return false;
        if (outcome === "open" && !s.holding) return false;
        if (habit && !habitCodes.has(s.code)) return false;
        return inYear(s.first, s.last) && named(s.name, s.code);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, outcome, year, habit, needle],
  );
  const stocksSorted = useMemo(() => {
    const o = STOCK_SORTS.find((x) => x.value === sortKey) ?? STOCK_SORTS[0];
    return sortBy(stocks, o.get, sort.dir);
  }, [stocks, sortKey, sort.dir]);
  const filtered = outcome !== "all" || year !== "all" || !!habit || !!needle;
  const lit = useMemo(() => {
    if (!filtered) return null;
    if (view === "rounds") return new Set(rounds.map((r) => r.id));
    const codes = new Set(stocks.map((s) => s.code));
    return new Set((data?.rounds ?? []).filter((r) => codes.has(r.code)).map((r) => r.id));
  }, [filtered, view, rounds, stocks, data]);

  // Deep link from the review page's habit table: /archive?tag=补仓 lists the rounds with that habit.
  useEffect(() => {
    const tag = params.get("tag");
    if (tag && (HABIT_TAGS as readonly string[]).includes(tag)) setHabit(tag as HabitTag);
  }, [params]);

  // Deep link from the review page: /archive?code=600000&on=2024-05-10 opens the round of that stock
  // that was running on that day (the review page counts each sale, so the day may be a partial sale).
  useEffect(() => {
    const code = params.get("code");
    if (!data || !code) return;
    const on = params.get("on");
    const i = data.rounds.findIndex((r) => r.code === code && (!on || (r.opened <= on && (r.closed ?? "9999") >= on)));
    if (i < 0) return;
    setLimit((l) => Math.max(l, i + 1));
    setOpen(data.rounds[i].id);
    setTimeout(() => rows.current.get(data.rounds[i].id)?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
  }, [data, params]);

  const pick = (r: ArchiveRound) => {
    const key = view === "rounds" ? r.id : r.code;
    const list = view === "rounds" ? roundsSorted.map((x) => x.id) : stocksSorted.map((x) => x.code);
    let i = list.indexOf(key);
    if (i < 0) {
      // The round is filtered out: clear the filters so the click always lands somewhere.
      setOutcome("all");
      setYear("all");
      setHabit(null);
      setQ("");
      i = (view === "rounds" ? data!.rounds.map((x) => x.id) : data!.stocks.map((x) => x.code)).indexOf(key);
    }
    setLimit((l) => Math.max(l, i + 1));
    setOpen(key);
    setTimeout(() => rows.current.get(key)?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
  };

  const S = data?.summary;
  const hotRound = hot ? data?.rounds.find((r) => r.id === hot) : undefined;
  const hotStock = hot && !hotRound ? data?.stocks.find((s) => s.code === hot) : undefined;
  const holding = data?.rounds.filter((r) => !r.closed).length ?? 0;

  const center = hotRound ? (
    <div>
      <p className="truncate text-[15px] font-[700]">{hotRound.name}</p>
      <p className="mt-0.5 text-[11px] tabular-nums text-ink-3">{span(hotRound.opened, hotRound.closed)}</p>
      <p className="readout mt-3 text-[28px]" style={{ color: tint(hotRound.pnl) }}>
        {wan(hotRound.pnl)}
      </p>
      <p className="mt-1 text-[12px] tabular-nums text-ink-2">
        {t("{r}，{n} 天", { r: pct(hotRound.ret), n: hotRound.hold_days })}{hotRound.closed ? "" : t("（未结）")}
      </p>
    </div>
  ) : hotStock ? (
    <div>
      <p className="truncate text-[15px] font-[700]">{hotStock.name}</p>
      <p className="mt-0.5 text-[11px] text-ink-3">
        {t("做过 {r} 轮，赚 {w} 轮", { r: hotStock.rounds, w: hotStock.wins })}
      </p>
      <p className="readout mt-3 text-[28px]" style={{ color: tint(hotStock.pnl) }}>
        {wan(hotStock.pnl)}
      </p>
    </div>
  ) : (
    <div>
      <p className="readout text-[44px]">{lit ? lit.size : (data?.rounds.length ?? 0)}</p>
      <p className="mt-1 text-[12px] text-ink-2">{lit ? t("轮符合条件，共 {n} 轮", { n: data?.rounds.length ?? 0 }) : holding ? t("轮交易，{n} 轮持有中", { n: holding }) : t("轮交易")}</p>
    </div>
  );

  return (
    <Page>
      <PageHead title={t("档案")}>
        {S && S.rounds > 0 && (
          <>
            <Readout label={t("已结清的盈亏")} value={wan(S.realized)} tone={S.realized} sub={S.since ? t("{n} 轮，自 {d}", { n: S.rounds, d: dot(S.since) }) : t("{n} 轮", { n: S.rounds })} />
            <Readout label={t("胜率（按轮）")} value={plainPct(S.win_rate)} />
            <Readout label={t("平均持有")} value={S.avg_hold_days === null ? "—" : t("{n} 天", { n: Math.round(S.avg_hold_days) })} />
            {S.interest_paid > 0 && <Readout label={t("融资利息")} value={wan(-S.interest_paid)} tone={-S.interest_paid} />}
          </>
        )}
      </PageHead>

      {error && <ErrorNote error={error} />}
      {data && data.rounds.length === 0 && <Empty>{t("还没有成交记录")}</Empty>}

      {data && data.rounds.length > 0 && (
        <div className="grid gap-12 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
          <div className="lg:sticky lg:top-8 lg:self-start">
            <StarTrails rounds={data.rounds} today={today} lit={lit} hot={hot} center={center} onHot={setHot} onPick={pick} />
          </div>

          <div className="min-w-0">
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <Segmented<View>
                value={view}
                onChange={(v) => {
                  setView(v);
                  setOpen(null);
                  setLimit(PAGE);
                }}
                options={[
                  { value: "rounds", label: t("按交易") },
                  { value: "stocks", label: t("按股票") },
                ]}
              />
              <Segmented<Outcome>
                value={outcome}
                onChange={(v) => {
                  setOutcome(v);
                  setLimit(PAGE);
                }}
                options={[
                  { value: "all", label: t("全部") },
                  { value: "win", label: t("赚") },
                  { value: "loss", label: t("亏") },
                  { value: "open", label: t("持有中") },
                ]}
              />
              <div className="flex items-center gap-1 text-[12px]" role="group" aria-label={t("习惯")}>
                {HABIT_TAGS.map((k) => (
                  <button
                    key={k}
                    aria-pressed={habit === k}
                    onClick={() => {
                      setHabit(habit === k ? null : k);
                      setLimit(PAGE);
                    }}
                    className={clsx("rounded-full border px-3 py-1 font-[600] transition-colors", habit === k ? "border-ink bg-ink text-black" : "border-line-2 text-ink-2 hover:text-ink")}
                  >
                    {tagLabel(k)}
                  </button>
                ))}
              </div>
              <label className="flex min-w-[150px] flex-1 items-center gap-2 border-b border-line-2 py-1.5 transition-colors focus-within:border-ink">
                <Search className="size-4 text-ink-3" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("股票名或代码")} className="w-full bg-transparent text-[14px] outline-none placeholder:text-ink-3" />
              </label>
            </div>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-[12px]">
              {years.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {["all", ...years].map((y) => (
                    <button
                      key={y}
                      onClick={() => {
                        setYear(y);
                        setLimit(PAGE);
                      }}
                      className={clsx("rounded-full px-3 py-1 font-[600] tabular-nums transition-colors", y === year ? "bg-ink text-black" : "text-ink-2 hover:text-ink")}
                    >
                      {y === "all" ? t("所有年份") : y}
                    </button>
                  ))}
                </div>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-1" role="group" aria-label={t("排序")}>
                <span className="mr-1 text-ink-3">{t("排序")}</span>
                {sorts.map((o) => {
                  const on = o.value === sortKey;
                  const Arrow = sort.dir === "desc" ? ArrowDown : ArrowUp;
                  return (
                    <button
                      key={o.value}
                      onClick={() => chooseSort(o.value)}
                      aria-pressed={on}
                      className={clsx("flex items-center gap-0.5 rounded-full px-2.5 py-1 font-[600] transition-colors", on ? "bg-ink text-black" : "text-ink-2 hover:text-ink")}
                    >
                      {t(o.label)}
                      {on && <Arrow className="size-3" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {view === "rounds" ? (
              <RoundList
                rounds={roundsSorted}
                all={data.rounds}
                limit={limit}
                open={open}
                rows={rows.current}
                onHot={setHot}
                onToggle={(id) => setOpen(open === id ? null : id)}
              />
            ) : (
              <StockList stocks={stocksSorted} rounds={data.rounds} limit={limit} open={open} rows={rows.current} onHot={setHot} onToggle={(c) => setOpen(open === c ? null : c)} />
            )}

            {(view === "rounds" ? rounds.length : stocks.length) > limit && (
              <button onClick={() => setLimit(limit + PAGE)} className="mt-4 h-10 w-full rounded-full border border-line-2 text-[13px] font-[650] transition-colors hover:border-ink/60">
                {t("再显示 {n} 条", { n: Math.min(PAGE, (view === "rounds" ? rounds.length : stocks.length) - limit) })}
              </button>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

function RoundList({ rounds, all, limit, open, rows, onHot, onToggle }: {
  rounds: ArchiveRound[];
  all: ArchiveRound[];
  limit: number;
  open: string | null;
  rows: Map<string, HTMLElement>;
  onHot: (id: string | null) => void;
  onToggle: (id: string) => void;
}) {
  if (!rounds.length) return <Empty>{t("没有符合条件的交易。")}</Empty>;
  return (
    <div onPointerLeave={() => onHot(null)}>
      <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-4 border-b border-line pb-2 text-[11px] text-ink-3 md:grid-cols-[minmax(0,1fr)_64px_104px_112px]">
        <span>{t("股票")}</span>
        <span className="hidden text-right md:block">{t("持有")}</span>
        <span className="hidden text-right md:block">{t("卖后 10 日最高")}</span>
        <span className="text-right">{t("盈亏")}</span>
      </div>
      {rounds.slice(0, limit).map((r) => {
        const isOpen = open === r.id;
        return (
          <div key={r.id} ref={(el) => void (el ? rows.set(r.id, el) : rows.delete(r.id))} className="border-b border-line">
            <button
              onClick={() => onToggle(r.id)}
              onPointerEnter={() => onHot(r.id)}
              aria-expanded={isOpen}
              className={clsx("grid w-full grid-cols-[minmax(0,1fr)_112px] items-center gap-4 py-3 text-left transition-colors hover:bg-surface md:grid-cols-[minmax(0,1fr)_64px_104px_112px]", isOpen && "bg-surface")}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate font-[650]">{r.name}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{r.code}</span>
                  {!r.closed && <Tag solid>{t("持有中")}</Tag>}
                  {HABIT_TAGS.map((k) => (r.tags[k] ? <Tag key={k}>{t("{tag} {n} 次", { tag: tagLabel(k), n: r.tags[k] })}</Tag> : null))}
                </span>
                <span className="mt-0.5 block text-[12px] tabular-nums text-ink-3">
                  {span(r.opened, r.closed)}
                  <span className="md:hidden">{t("，{n} 天", { n: r.hold_days })}</span>{t("，买 {b} 卖 {s}", { b: r.buys, s: r.sells })}
                </span>
              </span>
              <span className="hidden text-right text-[13px] tabular-nums text-ink-2 md:block">{t("{n} 天", { n: r.hold_days })}</span>
              <span className="hidden text-right tabular-nums md:block">
                {r.after_sell ? (
                  <>
                    <span className={clsx("block text-[13px]", r.after_sell.max >= 0.1 ? "font-[700] text-ink" : "text-ink-2")}>{pct(r.after_sell.max, 0)}</span>
                    <span className="block text-[11px] text-ink-3">{t("第 {n} 日 {v}", { n: r.after_sell.days, v: pct(r.after_sell.end, 0) })}</span>
                  </>
                ) : (
                  <span className="text-[13px] text-ink-3">—</span>
                )}
              </span>
              <span className="flex items-center justify-end gap-2 text-right tabular-nums">
                <span style={{ color: tint(r.pnl) }}>
                  <span className="block font-[700]">{wan(r.pnl)}</span>
                  <span className="block text-[11px] opacity-80">{pct(r.ret)}</span>
                </span>
                <ChevronDown className={clsx("size-4 shrink-0 text-ink-3 transition-transform", isOpen && "rotate-180")} />
              </span>
            </button>
            {isOpen && <RoundDetail r={r} siblings={all.filter((x) => x.code === r.code).length} />}
          </div>
        );
      })}
    </div>
  );
}

function useDetail(code: string) {
  return useApi<ArchiveDetail>(`/api/archive/${encodeURIComponent(code)}`);
}

function Legend() {
  return (
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-3">
      <span>— {t("收盘价")}</span>
      <span>- - {t("持仓成本")}</span>
      <span>▲ {t("买入")}</span>
      <span>▽ {t("卖出")}</span>
      <span>{t("浅底 持有期")}</span>
    </p>
  );
}

function Pending({ d }: { d?: ArchiveDetail }) {
  if (!d) return <div className="h-[260px] animate-pulse rounded-[12px] bg-surface" />;
  return <p className="rounded-[12px] border border-dashed border-line-2 px-4 py-10 text-center text-[13px] text-ink-3">{t("历史行情下载中")}</p>;
}

function RoundDetail({ r, siblings }: { r: ArchiveRound; siblings: number }) {
  const { data: d, error } = useDetail(r.code);
  const [whole, setWhole] = useState(false);
  const [all, setAll] = useState(false);
  const end = r.closed ?? "9999-12-31";
  // The table sums each day's fills per side; a busy day can hold dozens of small orders.
  const days = useMemo(() => {
    const m = new Map<string, { date: string; side: "buy" | "sell"; n: number; qty: number; amount: number; tags: Map<string, string[]> }>();
    for (const f of d?.fills ?? []) {
      if (f.date < r.opened || f.date > end) continue;
      const k = `${f.date}:${f.side}`;
      const g = m.get(k) ?? { date: f.date, side: f.side, n: 0, qty: 0, amount: 0, tags: new Map() };
      g.n += 1;
      g.qty += f.qty;
      g.amount += f.qty * f.price;
      for (const tag of f.tags) {
        const key = tagKey(tag) ?? tag;
        g.tags.set(key, [...(g.tags.get(key) ?? []), tag]);
      }
      m.set(k, g);
    }
    return [...m.values()];
  }, [d, r.opened, end]);
  const DAYS = 8;
  return (
    <div className="pb-6 pt-2">
      {error ? (
        <p className="text-[13px] text-ink-2">{t("读不到这只股票：{msg}", { msg: error.message })}</p>
      ) : d && !d.history_pending ? (
        <>
          <StockTrace d={d} focus={whole ? undefined : { opened: r.opened, closed: r.closed }} />
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Legend />
            {siblings > 1 && (
              <button onClick={() => setWhole(!whole)} className="mt-1.5 text-[12px] font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
                {whole ? t("只看这一轮") : t("看这只股票全部 {n} 轮", { n: siblings })}
              </button>
            )}
          </div>
        </>
      ) : (
        <Pending d={d} />
      )}

      <div className="mt-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_220px]">
        <table className="w-full text-[12px] tabular-nums">
          <thead className="text-ink-3">
            <tr className="text-left">
              <th className="pb-1.5 font-[500]">{t("日期")}</th>
              <th className="pb-1.5 font-[500]">{t("方向")}</th>
              <th className="pb-1.5 font-[500]">{t("标签")}</th>
              <th className="pb-1.5 text-right font-[500]">{t("笔数")}</th>
              <th className="pb-1.5 text-right font-[500]">{t("均价")}</th>
              <th className="pb-1.5 text-right font-[500]">{t("股数")}</th>
              <th className="pb-1.5 text-right font-[500]">{t("金额")}</th>
            </tr>
          </thead>
          <tbody>
            {(all ? days : days.slice(0, DAYS)).map((f) => {
              const avg = f.amount / f.qty;
              return (
                <tr key={`${f.date}:${f.side}`} className="border-t border-line">
                  <td className="py-1.5 text-ink-2">{f.date}</td>
                  <td className={clsx("py-1.5", f.side === "buy" ? "font-[650]" : "text-ink-2")}>{f.side === "buy" ? t("买入") : t("卖出")}</td>
                  <td className="py-1.5">
                    <span className="flex flex-wrap gap-1">
                      {[...f.tags].map(([key, all]) => (
                        <span key={key} title={all.join(t("；"))} className={clsx("rounded-full px-1.5 text-[11px]", (HABIT_TAGS as readonly string[]).includes(key) ? "bg-ink font-[650] text-black" : "border border-line-2 text-ink-2")}>
                          {tagLabel(key)}
                          {all.length > 1 ? ` ×${all.length}` : ""}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="py-1.5 text-right text-ink-2">{f.n}</td>
                  <td className="py-1.5 text-right">{avg.toFixed(avg >= 100 ? 2 : 3)}</td>
                  <td className="py-1.5 text-right">{money(f.qty)}</td>
                  <td className="py-1.5 text-right text-ink-2">{money(f.amount)}</td>
                </tr>
              );
            })}
            {days.length > DAYS && (
              <tr className="border-t border-line">
                <td colSpan={7} className="pt-2">
                  <button onClick={() => setAll(!all)} className="text-[12px] font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
                    {all ? t("收起") : t("显示全部 {n} 天", { n: days.length })}
                  </button>
                </td>
              </tr>
            )}
            {d && !days.length && (
              <tr>
                <td colSpan={7} className="py-3 text-ink-3">
                  {t("这一轮没有带价格的成交记录。")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <dl className="grid content-start gap-3 text-[12px]">
          <div>
            <dt className="text-ink-3">{t("最多投入")}</dt>
            <dd className="readout mt-0.5 text-[18px]">{money(r.peak_cost)}</dd>
          </div>
          {!!r.tags[HABIT_TAGS[0]] && (
            <div>
              <dt className="text-ink-3">{t("在成本价下方又买")}</dt>
              <dd className="mt-0.5 text-[14px] font-[650]">{t("{n} 次", { n: r.tags[HABIT_TAGS[0]] })}</dd>
            </div>
          )}
          {r.after_sell && (
            <div>
              <dt className="text-ink-3">{t("清仓后 {n} 个交易日", { n: r.after_sell.days })}</dt>
              <dd className="mt-0.5 text-[13px] leading-5">
                {t("最高比卖价 {m}，第 {n} 日 {e}", { m: pct(r.after_sell.max), n: r.after_sell.days, e: pct(r.after_sell.end) })}
              </dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}

function StockList({ stocks, rounds, limit, open, rows, onHot, onToggle }: {
  stocks: ArchiveStock[];
  rounds: ArchiveRound[];
  limit: number;
  open: string | null;
  rows: Map<string, HTMLElement>;
  onHot: (code: string | null) => void;
  onToggle: (code: string) => void;
}) {
  if (!stocks.length) return <Empty>{t("没有符合条件的股票。")}</Empty>;
  return (
    <div onPointerLeave={() => onHot(null)}>
      <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-4 border-b border-line pb-2 text-[11px] text-ink-3 md:grid-cols-[minmax(0,1fr)_96px_112px]">
        <span>{t("股票")}</span>
        <span className="hidden text-right md:block">{t("赚 / 做过")}</span>
        <span className="text-right">{t("累计盈亏")}</span>
      </div>
      {stocks.slice(0, limit).map((s) => {
        const isOpen = open === s.code;
        return (
          <div key={s.code} ref={(el) => void (el ? rows.set(s.code, el) : rows.delete(s.code))} className="border-b border-line">
            <button
              onClick={() => onToggle(s.code)}
              onPointerEnter={() => onHot(s.code)}
              aria-expanded={isOpen}
              className={clsx("grid w-full grid-cols-[minmax(0,1fr)_112px] items-center gap-4 py-3 text-left transition-colors hover:bg-surface md:grid-cols-[minmax(0,1fr)_96px_112px]", isOpen && "bg-surface")}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate font-[650]">{s.name}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-3">{s.code}</span>
                  {s.holding && <Tag solid>{t("持有中")}</Tag>}
                </span>
                <span className="mt-0.5 block text-[12px] tabular-nums text-ink-3">
                  {dot(s.first)} – {dot(s.last)}
                  <span className="md:hidden">{t("，做过 {n} 轮", { n: s.rounds })}</span>
                </span>
              </span>
              <span className="hidden text-right text-[13px] tabular-nums text-ink-2 md:block">
                {t("{w} / {n} 轮", { w: s.wins, n: s.rounds })}
              </span>
              <span className="flex items-center justify-end gap-2 tabular-nums">
                <span className="font-[700]" style={{ color: tint(s.pnl) }}>
                  {wan(s.pnl)}
                </span>
                <ChevronDown className={clsx("size-4 shrink-0 text-ink-3 transition-transform", isOpen && "rotate-180")} />
              </span>
            </button>
            {isOpen && <StockDetail code={s.code} rounds={rounds.filter((r) => r.code === s.code)} />}
          </div>
        );
      })}
    </div>
  );
}

function StockDetail({ code, rounds }: { code: string; rounds: ArchiveRound[] }) {
  const { data: d, error } = useDetail(code);
  return (
    <div className="pb-6 pt-2">
      {error ? (
        <p className="text-[13px] text-ink-2">{t("读不到这只股票：{msg}", { msg: error.message })}</p>
      ) : d && !d.history_pending ? (
        <>
          <StockTrace d={d} />
          <Legend />
        </>
      ) : (
        <Pending d={d} />
      )}
      <ul className="mt-5 text-[12px] tabular-nums">
        {rounds.map((r) => (
          <li key={r.id} className="flex items-baseline justify-between gap-4 border-t border-line py-2">
            <span className="text-ink-2">
              {span(r.opened, r.closed)}{t("，{n} 天", { n: r.hold_days })}{t("，买 {b} 卖 {s}", { b: r.buys, s: r.sells })}
            </span>
            <span className="font-[650]" style={{ color: tint(r.pnl) }}>
              {wan(r.pnl)} <span className="font-[400] opacity-80">{pct(r.ret)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
