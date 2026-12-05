"use client";

import { Trash2 } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { ActionButton, Empty, ErrorNote, Field, Page, PageHead, Plate, Readout, Segmented, Switch, inputClass, textareaClass } from "@/components/ui";
import { send, useApi, type Crowding, type Dashboard, type Margin, type Position, type PositionSize, type Risk, type Rule } from "@/lib/api";
import NewsRules, { BATCH_KINDS } from "@/components/intel/NewsRules";
import { msg, t } from "@/lib/i18n";
import { flow, pct, plainPct, todayCn } from "@/lib/format";
import { yuan } from "@/components/desk/data";

type Rules = { kinds: Record<string, string>; rules: Rule[] };
type Event = { at: string; message: string; pushed: boolean };
type Sig = { at: string; strategy: string; code: string; side: string; price: number | null; reason: string };
type Pos = { positions: Position[]; margin: Margin };

/** Rule names by kind, as alerts/rules.RULE_LABELS has them; the backend label is the fallback. */
const RULE_NAME: Record<string, string> = {
  PRICE_BELOW: msg("跌破提醒价"),
  PRICE_ABOVE: msg("突破提醒价"),
  POSITION_SHARE_MAX: msg("单票占比过高"),
  LEVERAGE_MAX: msg("杠杆过高"),
  MAINT_RATIO_MIN: msg("维持担保比例过低"),
  DAILY_DRAWDOWN_MAX: msg("今日亏损到上限"),
  DRAWDOWN_TIER: msg("回撤进入冷静期"),
};
const ruleName = (kind: string, fallback: string) => (RULE_NAME[kind] ? t(RULE_NAME[kind]) : fallback);

const RATIO = ["POSITION_SHARE_MAX", "DAILY_DRAWDOWN_MAX", "MAINT_RATIO_MIN", "DRAWDOWN_TIER"];
const fmt = (kind: string, v: number) => (RATIO.includes(kind) ? `${(v * 100).toFixed(kind === "DAILY_DRAWDOWN_MAX" ? 1 : 0)}%` : kind === "LEVERAGE_MAX" ? `${v.toFixed(2)}×` : v.toFixed(2));

/** Where each rule stands right now, from the same numbers the backend checks. */
function reading(r: Rule, pos?: Pos, dash?: Dashboard, risk?: Risk): { now: number | null; who?: string; bad: boolean; lowIsBad: boolean } {
  const m = pos?.margin;
  switch (r.kind) {
    case "POSITION_SHARE_MAX": {
      const top = [...(pos?.positions ?? [])].sort((a, b) => (b.share_of_net ?? 0) - (a.share_of_net ?? 0))[0];
      const v = top?.share_of_net ?? null;
      return { now: v, who: top?.name, bad: v !== null && v > r.threshold, lowIsBad: false };
    }
    case "LEVERAGE_MAX": {
      const v = m?.leverage ?? null;
      return { now: v, bad: v !== null && v > r.threshold, lowIsBad: false };
    }
    case "MAINT_RATIO_MIN": {
      const v = m?.liability ? m.maintenance_ratio : null;
      return { now: v, bad: v !== null && v < r.threshold, lowIsBad: true };
    }
    case "DAILY_DRAWDOWN_MAX": {
      const net = m?.net_asset ?? 0;
      const v = net && dash ? Math.max(0, -dash.today_pnl) / net : null;
      return { now: v, bad: v !== null && v >= r.threshold, lowIsBad: false };
    }
    case "DRAWDOWN_TIER": {
      const v = risk ? Math.abs(risk.drawdown) : null;
      return { now: v, bad: v !== null && v >= r.threshold, lowIsBad: false };
    }
    case "PRICE_BELOW":
    case "PRICE_ABOVE": {
      const v = r.price; // quoted for any code, held or not (/api/rules)
      return { now: v, who: r.name ?? undefined, bad: v !== null && (r.kind === "PRICE_BELOW" ? v <= r.threshold : v >= r.threshold), lowIsBad: r.kind === "PRICE_BELOW" };
    }
  }
  return { now: null, bad: false, lowIsBad: false };
}

/** How a threshold is typed and dragged: shown in percent / times / yuan, moved in sensible steps. */
const UNIT: Record<string, { scale: number; step: number; min: number; max: number; suffix: string; digits: number }> = {
  POSITION_SHARE_MAX: { scale: 100, step: 0.01, min: 0.05, max: 1, suffix: "%", digits: 0 },
  DAILY_DRAWDOWN_MAX: { scale: 100, step: 0.001, min: 0.002, max: 0.2, suffix: "%", digits: 1 },
  MAINT_RATIO_MIN: { scale: 100, step: 0.05, min: 1.1, max: 5, suffix: "%", digits: 0 },
  LEVERAGE_MAX: { scale: 1, step: 0.05, min: 1, max: 3, suffix: "×", digits: 2 },
  DRAWDOWN_TIER: { scale: 100, step: 0.01, min: 0.02, max: 0.5, suffix: "%", digits: 0 },
  PRICE_BELOW: { scale: 1, step: 0.01, min: 0.01, max: 1e6, suffix: "", digits: 2 },
  PRICE_ABOVE: { scale: 1, step: 0.01, min: 0.01, max: 1e6, suffix: "", digits: 2 },
};
const snap = (kind: string, v: number) => {
  const u = UNIT[kind];
  return Math.min(u.max, Math.max(u.min, Math.round(v / u.step) * u.step));
};

/** One guard rail: a scale with your line on it and a lit dot where things are now. Drag the line, or
 *  click its number to type a new one. */
function Rail({ r, pos, dash, risk, onToggle, onDelete, onThreshold }: {
  r: Rule;
  pos?: Pos;
  dash?: Dashboard;
  risk?: Risk;
  onToggle: (v: boolean) => void;
  onDelete: () => void;
  onThreshold: (v: number) => Promise<void>;
}) {
  const g = reading(r, pos, dash, risk);
  const name = ruleName(r.kind, r.label);
  const [draft, setDraft] = useState<number | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [frozenTop, setFrozenTop] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const u = UNIT[r.kind];
  const thr = draft ?? r.threshold;
  // Scale runs from 0 to a bit past whichever is larger; it holds still while you drag.
  const top = frozenTop ?? Math.max(r.threshold * 1.6, (g.now ?? 0) * 1.15, 1e-6);
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / top) * 100))}%`;
  const bad = g.now !== null && (g.lowIsBad ? g.now < thr : ["DAILY_DRAWDOWN_MAX", "DRAWDOWN_TIER"].includes(r.kind) ? g.now >= thr : g.now > thr);
  const gap = g.now === null ? null : g.lowIsBad ? g.now - thr : thr - g.now;

  const valueAt = (clientX: number) => {
    const b = bar.current!.getBoundingClientRect();
    return snap(r.kind, ((clientX - b.left) / b.width) * top);
  };
  const commit = async (v: number) => {
    if (Math.abs(v - r.threshold) > 1e-9) await onThreshold(v);
    setDraft(null);
    setFrozenTop(null);
  };
  const submitTyped = async () => {
    const n = Number((typing ?? "").replace(/[%×,\s]/g, ""));
    setTyping(null);
    if (Number.isFinite(n) && n > 0) await commit(snap(r.kind, n / u.scale));
  };

  return (
    <div className={`group grid gap-x-8 gap-y-3 border-t border-line py-5 transition-opacity md:grid-cols-[minmax(0,240px)_minmax(0,1fr)_auto] md:items-center ${r.enabled ? "" : "opacity-40"}`}>
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-[15px] font-[650]">
          {name}
          {r.code && <span className="text-[13px] font-[500] tabular-nums text-ink-3">{r.code}</span>}
          {bad && r.enabled && <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-[700] text-black">{t("越线")}</span>}
        </p>
        <p className="mt-1 text-[12px] tabular-nums text-ink-3">
          {g.now === null ? t("暂时读不到当前值") : g.who ? t("现在 {v}（{who}）", { v: fmt(r.kind, g.now), who: g.who }) : t("现在 {v}", { v: fmt(r.kind, g.now) })}
          {gap !== null && !bad && t("，离线还差 {v}", { v: fmt(r.kind, Math.abs(gap)) })}
        </p>
      </div>

      <div ref={bar} className="relative h-9 touch-none select-none">
        <div className="absolute inset-x-0 top-1/2 h-px bg-line-2" />
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <span key={t} className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-line-2" style={{ left: `${t * 100}%` }} />
        ))}
        {/* the forbidden side of the line, hatched */}
        <span
          className="absolute top-1/2 h-3 -translate-y-1/2"
          style={{
            left: g.lowIsBad ? 0 : x(thr),
            right: g.lowIsBad ? `calc(100% - ${x(thr)})` : 0,
            background: "repeating-linear-gradient(135deg, rgba(242,242,238,.22) 0 1px, transparent 1px 6px)",
          }}
        />
        {g.now !== null && (
          <span
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink transition-[left] duration-700"
            style={{ left: x(g.now), boxShadow: bad ? "0 0 0 4px rgba(242,242,238,.18), 0 0 18px 4px rgba(242,242,238,.7)" : "0 0 10px rgba(242,242,238,.5)" }}
          />
        )}
        {/* your line: drag it */}
        <span
          role="slider"
          tabIndex={0}
          aria-label={t("{name}的线", { name })}
          aria-valuenow={thr}
          aria-valuetext={fmt(r.kind, thr)}
          className="absolute top-0 flex h-full w-5 -translate-x-1/2 cursor-ew-resize justify-center outline-none [&:focus-visible>span]:shadow-[0_0_0_3px_rgba(242,242,238,.35)]"
          style={{ left: x(thr) }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setFrozenTop(top);
            setDraft(valueAt(e.clientX));
          }}
          onPointerMove={(e) => draft !== null && e.buttons && setDraft(valueAt(e.clientX))}
          onPointerUp={() => draft !== null && commit(draft)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
            if (d) {
              e.preventDefault();
              commit(snap(r.kind, r.threshold + d * u.step));
            }
          }}
        >
          <span className={`h-full w-[2px] bg-ink transition-[width] ${draft !== null ? "w-[3px] shadow-[0_0_12px_rgba(242,242,238,.8)]" : "group-hover:w-[3px]"}`} />
        </span>
        {typing === null ? (
          <button
            onClick={() => setTyping((thr * u.scale).toFixed(u.digits))}
            className="absolute -top-3.5 -translate-x-1/2 rounded px-1 text-[11px] tabular-nums text-ink-2 underline decoration-dotted decoration-ink-3 underline-offset-2 hover:text-ink"
            style={{ left: x(thr) }}
            title={t("点一下改数字，或拖动竖线")}
          >
            {fmt(r.kind, thr)}
          </button>
        ) : (
          <input
            autoFocus
            value={typing}
            inputMode="decimal"
            onChange={(e) => setTyping(e.target.value)}
            onBlur={submitTyped}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitTyped();
              if (e.key === "Escape") setTyping(null);
            }}
            className="absolute -top-4 w-[64px] -translate-x-1/2 rounded border border-ink/60 bg-black px-1 text-center text-[12px] tabular-nums outline-none"
            style={{ left: x(thr) }}
            aria-label={t("{name}，单位{u}", { name, u: u.suffix || t("元") })}
          />
        )}
      </div>

      <div className="flex items-center gap-3 justify-self-end">
        <button aria-label={t("删除规则")} onClick={onDelete} className="rounded-full p-1.5 text-ink-3 opacity-0 transition-opacity hover:text-ink group-hover:opacity-100 focus-visible:opacity-100">
          <Trash2 className="size-4" />
        </button>
        <Switch on={r.enabled} onChange={onToggle} label={name} />
      </div>
    </div>
  );
}

/** Your own plan drawn as a price ladder: target, entry and stop at true spacing, with the reward-to-risk. */
function Ladder({ buy, stop, target }: { buy: number; stop: number; target: number | null }) {
  const ok = buy > 0 && stop > 0 && stop < buy && (target === null || target > buy);
  if (!ok) {
    return <p className="text-[13px] text-ink-3">{t("填买入价和止损价")}</p>;
  }
  const hi = target ?? buy + (buy - stop);
  const lo = stop;
  const pad = (hi - lo) * 0.12;
  const y = (p: number) => `${((hi + pad - p) / (hi - lo + 2 * pad)) * 100}%`;
  const risk = buy - stop;
  const rr = target ? (target - buy) / risk : null;
  const rows = [
    ...(target ? [{ p: target, k: t("目标"), d: (target / buy - 1) * 100 }] : []),
    { p: buy, k: t("买入"), d: 0, entry: true },
    { p: stop, k: t("止损"), d: (stop / buy - 1) * 100 },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-8">
      <div className="relative h-[220px]">
        <div className="absolute inset-y-0 left-[38%] w-px bg-line-2" />
        {/* the risk and reward spans */}
        <span className="absolute left-[calc(38%-5px)] w-[10px] border border-line-2" style={{ top: y(buy), bottom: `calc(100% - ${y(stop)})`, background: "repeating-linear-gradient(135deg, rgba(242,242,238,.25) 0 1px, transparent 1px 5px)" }} />
        {target && <span className="absolute left-[calc(38%-5px)] w-[10px] bg-ink/80" style={{ top: y(target), bottom: `calc(100% - ${y(buy)})` }} />}
        {rows.map((r) => (
          <div key={r.k} className="absolute inset-x-0 flex -translate-y-1/2 items-center gap-3" style={{ top: y(r.p) }}>
            <span className="w-[32%] text-right text-[12px] text-ink-2">{r.k}</span>
            <span className={`h-px flex-1 ${"entry" in r ? "bg-ink" : "bg-line-2"}`} />
            <span className="w-[88px] text-right">
              <span className="block text-[15px] font-[700] tabular-nums">{r.p.toFixed(2)}</span>
              <span className="block text-[11px] tabular-nums text-ink-3">{r.d ? `${r.d > 0 ? "+" : ""}${r.d.toFixed(1)}%` : t("入场")}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-col justify-center gap-6">
        <Readout label={t("盈亏比")} value={rr ? `${rr.toFixed(1)} : 1` : "—"} size={28} sub={rr ? (rr < 1.5 ? t("目标离入场太近") : t("按计划执行")) : t("没填目标价")} />
        <Readout label={t("每股风险")} value={risk.toFixed(2)} size={20} sub={`${((risk / buy) * 100).toFixed(1)}%`} />
      </div>
    </div>
  );
}

/** How many shares the plan allows by the user's own rules: a stop-out loses at most the single-trade risk
 *  (halved in a drawdown tier), in whole lots, within the single-stock cap (engine/risk.position_size). */
function Sizer({ buy, stop }: { buy: number; stop: number }) {
  const q = useDeferredValue(buy > 0 && stop > 0 && stop < buy ? `/api/risk/size?buy=${buy}&stop=${stop}` : null);
  const z = useApi<PositionSize>(q, 0, true).data;
  if (!q || !z) return null;
  const r = z.risk;
  const why = [
    t("单笔风险 {p}% 净资产", { p: +(r.risk_pct * 100).toFixed(2) }),
    ...(r.risk_mult < 1 ? [r.state === "cooling" ? t("冷静期减半") : t("只减不加期间减半")] : []),
    ...(z.shares === 0 && z.budget > 0 ? [t("额度不够买 1 手")] : []),
    ...(z.capped ? [r.weak ? t("已按环境偏弱时的单只上限 {p}% 截断", { p: Math.round(r.single_cap * 100) }) : t("已按单只上限 {p}% 截断", { p: Math.round(r.single_cap * 100) })] : []),
  ];
  return (
    <div className="grid grid-cols-2 gap-6 border-t border-line pt-6 sm:grid-cols-3">
      <Readout label={t("按你的规则可买")} value={t("{n} 股", { n: z.shares.toLocaleString() })} size={28} sub={why.join(" · ")} />
      <Readout label={t("要花")} value={yuan(z.cost)} size={20} sub={t("占净资产 {p}%", { p: (z.share_of_net * 100).toFixed(1) })} />
      <Readout label={t("止损最多亏")} value={yuan(z.shares * (buy - stop))} size={20} sub={t("额度 {v}", { v: yuan(z.budget) })} />
      {r.enabled && r.state === "reduce_only" && <p className="col-span-full text-[13px] font-[650]">{t("提醒：现在在你的只减不加线以下")}</p>}
      {r.total_cap !== null && z.holdings_after !== null && z.holdings_after > r.total_cap && (
        <p className="col-span-full text-[13px] font-[650]">
          {t("提醒：买完总仓位 {a}，超过环境偏弱时的 {c}", { a: `${Math.round(z.holdings_after * 100)}%`, c: `${Math.round(r.total_cap * 100)}%` })}
        </p>
      )}
    </div>
  );
}

const CROWD_NAME: Record<string, string> = {
  board_gain: msg("板块近 3 个月涨幅"),
  margin_pct: msg("融资余额在近 1 年的分位"),
  org_sell: msg("近 5 个交易日龙虎榜机构"),
};

/** The user's crowding rule (rule 6) for the share being planned: each check lit when past the user's line. */
function CrowdCheck({ code }: { code: string }) {
  const c = useApi<Crowding>(/^\d{6}$/.test(code) ? `/api/intel/crowding/${code}` : null).data;
  if (!c) return null;
  const read = (x: Crowding["checks"][number]) => {
    if (!x.known || x.value === null) return x.key === "org_sell" ? t("没有上榜") : t("暂时读不到");
    if (x.key === "board_gain") return t("{b} {v}，你的线 {l}", { b: x.board ?? "", v: pct(x.value, 0), l: plainPct(x.line ?? 0) });
    if (x.key === "margin_pct") return t("{v}，你的线 {l}", { v: plainPct(x.value), l: plainPct(x.line ?? 0) });
    return t("{n} 次，合计净买 {v}", { n: x.days ?? 0, v: flow(x.value) });
  };
  return (
    <div className="border-t border-line pt-6">
      <p className="mb-3 flex items-center gap-2 text-[12px] text-ink-2">
        {t("拥挤度（你的规则）")}
        {c.hit && <span className="rounded-full bg-ink px-2 py-0.5 text-[11px] font-[700] text-black">{t("有一项过线")}</span>}
      </p>
      <ul className="space-y-1.5 text-[13px]">
        {c.checks.map((x) => (
          <li key={x.key} className={`flex items-center gap-2 ${x.hit ? "font-[650] text-ink" : "text-ink-2"}`}>
            <span className={`size-2 shrink-0 rounded-full ${x.hit ? "bg-ink shadow-[0_0_8px_#F2F2EE]" : "border border-line-2"}`} />
            <span className="text-ink-3">{t(CROWD_NAME[x.key])}</span>
            <span className="tabular-nums">{read(x)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Alerts() {
  const rules = useApi<Rules>("/api/rules");
  const events = useApi<Event[]>("/api/alerts", 60_000);
  const signals = useApi<Sig[]>("/api/signals");
  const pos = useApi<Pos>("/api/positions", 60_000);
  const dash = useApi<Dashboard>("/api/dashboard", 60_000);
  const risk = useApi<Risk>("/api/risk", 300_000);
  const [price, setPrice] = useState<{ code: string; kind: "PRICE_BELOW" | "PRICE_ABOVE"; threshold: string }>({ code: "", kind: "PRICE_BELOW", threshold: "" });
  const [plan, setPlan] = useState({ code: "", buy_price: "", stop_price: "", target_price: "", reason: "" });

  // news and move rules have no line to drag: they live in their own plate (NewsRules)
  const list = (rules.data?.rules ?? []).filter((r) => !BATCH_KINDS.includes(r.kind));
  const missing = Object.entries(rules.data?.kinds ?? {}).filter(([k]) => !k.startsWith("PRICE") && !BATCH_KINDS.includes(k) && !list.some((r) => r.kind === k));
  const breached = useMemo(() => list.filter((r) => r.enabled && reading(r, pos.data, dash.data, risk.data).bad).length, [list, pos.data, dash.data, risk.data]);
  const today = todayCn();
  const firedToday = (events.data ?? []).filter((e) => e.at.startsWith(today)).length;

  const update = async (r: Rule, patch: Partial<Rule>) => {
    await send(`/api/rules/${r.id}`, "PATCH", { kind: r.kind, code: r.code, threshold: r.threshold, note: r.note, enabled: r.enabled, ...patch });
    await rules.mutate();
  };

  return (
    <Page>
      <PageHead title={t("提醒")}>
        <Readout label={t("正在越线")} value={t("{n} 条", { n: breached })} size={34} />
        <Readout label={t("今天触发")} value={t("{n} 次", { n: firedToday })} size={34} />
      </PageHead>
      {rules.error && <ErrorNote error={rules.error} />}

      <div className="flex flex-col gap-16">
        <Plate label={t("护栏")}>
          {list.length ? (
            <div className="[&>*:first-child]:border-t-0 [&>*:first-child]:pt-0">
              {list.map((r) => (
                <Rail
                  key={r.id}
                  r={r}
                  pos={pos.data}
                  dash={dash.data}
                  risk={risk.data}
                  onToggle={(v) => update(r, { enabled: v })}
                  onThreshold={(v) => update(r, { threshold: v, note: "" })}
                  onDelete={async () => {
                    await send(`/api/rules/${r.id}`, "DELETE");
                    await rules.mutate();
                  }}
                />
              ))}
            </div>
          ) : (
            <Empty>{t("还没有规则")}</Empty>
          )}
          {missing.length > 0 && (
            <p className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-ink-3">{t("加回")}</span>
              {missing.map(([kind, label]) => (
                <button
                  key={kind}
                  onClick={async () => {
                    await send("/api/rules", "POST", { kind });
                    await rules.mutate();
                  }}
                  className="rounded-full border border-line-2 px-3 py-1 font-[600] text-ink-2 transition-colors hover:border-ink/60 hover:text-ink"
                >
                  {ruleName(kind, label)}
                </button>
              ))}
            </p>
          )}
          <div className="mt-6 grid gap-6 border-t border-line pt-6 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <div>
              <p className="mb-2 text-[12px] text-ink-2">{t("加一条价格提醒")}</p>
              <Segmented value={price.kind} onChange={(k) => setPrice({ ...price, kind: k })} options={[{ value: "PRICE_BELOW", label: t("跌破") }, { value: "PRICE_ABOVE", label: t("突破") }]} />
            </div>
            <Field label={t("股票代码")}><input className={inputClass} inputMode="numeric" maxLength={6} placeholder="000651" value={price.code} onChange={(e) => setPrice({ ...price, code: e.target.value })} /></Field>
            <Field label={t("价格")}><input className={inputClass} inputMode="decimal" placeholder="6.50" value={price.threshold} onChange={(e) => setPrice({ ...price, threshold: e.target.value })} /></Field>
            <ActionButton
              onAction={async () => {
                await send("/api/rules", "POST", { kind: price.kind, code: price.code.trim(), threshold: Number(price.threshold) });
                setPrice({ code: "", kind: "PRICE_BELOW", threshold: "" });
                await rules.mutate();
              }}
            >
              {t("添加")}
            </ActionButton>
          </div>
        </Plate>

        <Plate label={t("快讯和异动提醒")} help={t("新快讯里出现你设的关键词或人物、提到你持有的股票，或者你持有的股票出现急涨急跌、封板开板时推送。快讯每两分钟看一次、异动每分钟看一次，同一批合成一条。")}>
          <NewsRules />
        </Plate>

        {/* two columns on wide screens: write a plan on the left, see what fired on the right */}
        <div className="grid items-start gap-16 lg:grid-cols-2 lg:gap-12">
          <Plate label={t("下单前计划卡")} help={t("保存后自动加上止损提醒，填了目标价也会加目标价提醒。时间止损 10 个交易日。")}>
            <div className="flex flex-col gap-10">
              <div className="flex flex-col gap-6">
                <div className="grid grid-cols-2 gap-x-6 gap-y-6">
                  <Field label={t("股票代码")}><input className={inputClass} inputMode="numeric" maxLength={6} value={plan.code} onChange={(e) => setPlan({ ...plan, code: e.target.value })} /></Field>
                  <Field label={t("买入价")}><input className={inputClass} inputMode="decimal" value={plan.buy_price} onChange={(e) => setPlan({ ...plan, buy_price: e.target.value })} /></Field>
                  <Field label={t("止损价")}><input className={inputClass} inputMode="decimal" value={plan.stop_price} onChange={(e) => setPlan({ ...plan, stop_price: e.target.value })} /></Field>
                  <Field label={t("目标价（可选）")}><input className={inputClass} inputMode="decimal" value={plan.target_price} onChange={(e) => setPlan({ ...plan, target_price: e.target.value })} /></Field>
                </div>
                <Field label={t("买入理由")}><textarea className={textareaClass} rows={3} placeholder={t("为什么是这只、为什么是现在")} value={plan.reason} onChange={(e) => setPlan({ ...plan, reason: e.target.value })} /></Field>
                <ActionButton
                  className="w-full sm:w-auto"
                  onAction={async () => {
                    const tenTradingDays = todayCn(14);
                    await send("/api/plans", "POST", {
                      code: plan.code.trim(),
                      buy_price: Number(plan.buy_price),
                      stop_price: Number(plan.stop_price),
                      target_price: plan.target_price ? Number(plan.target_price) : null,
                      time_stop: tenTradingDays,
                      reason: plan.reason,
                    });
                    setPlan({ code: "", buy_price: "", stop_price: "", target_price: "", reason: "" });
                    await rules.mutate();
                  }}
                >
                  {t("保存计划")}
                </ActionButton>
              </div>
              <Ladder buy={Number(plan.buy_price)} stop={Number(plan.stop_price)} target={plan.target_price ? Number(plan.target_price) : null} />
              <Sizer buy={Number(plan.buy_price)} stop={Number(plan.stop_price)} />
              <CrowdCheck code={plan.code.trim()} />
            </div>
          </Plate>
          <div className="flex flex-col gap-16">
          <Plate label={t("提醒记录")}>
            {events.data?.length ? (
              <ol className="relative ml-1 border-l border-line-2">
                {events.data.slice(0, 20).map((e, i) => (
                  <li key={i} className="relative pb-5 pl-5 last:pb-0">
                    <span className={`absolute -left-[4.5px] top-1.5 size-2 rounded-full ${i === 0 ? "bg-ink shadow-[0_0_10px_#F2F2EE]" : "bg-ink-3"}`} />
                    <p className="text-[14px] leading-6">{e.message.replace(/^\[Antares\]\s*/, "")}</p>
                    <p className="text-[11px] tabular-nums text-ink-3">
                      {e.at.replace("T", " ").slice(0, 16)}{t("，")}{e.pushed ? t("已推送") : t("未推送")}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty>{t("还没有触发过提醒")}</Empty>
            )}
          </Plate>
          {/* Only for people who run their own strategy programs: shown once a signal has arrived. */}
          {!!signals.data?.length && (
            <Plate label={t("策略信号")} help={t("外部程序（QMT、PTrade 等）发到 /api/signals 的信号，只提醒，不下单。")}>
              <ul>
                {signals.data.map((s, i) => (
                  <li key={i} className="flex items-baseline gap-4 border-t border-line py-3 text-[14px] first:border-0 first:pt-0">
                    <span className="flex-1 truncate">{s.strategy}</span>
                    <span className="font-[650]">{s.side === "buy" ? t("买入") : t("卖出")}</span>
                    <span className="tabular-nums text-ink-2">{s.code}</span>
                    <span className="text-[12px] tabular-nums text-ink-3">{s.at.slice(5, 16).replace("T", " ")}</span>
                  </li>
                ))}
              </ul>
            </Plate>
          )}
          </div>
        </div>
      </div>
    </Page>
  );
}
