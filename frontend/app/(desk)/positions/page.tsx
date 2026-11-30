"use client";

import { ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import HoldingOrbit, { type Sector } from "@/components/desk/HoldingOrbit";
import { useBoards } from "@/components/market/HeldSectors";
import { MarginRuler } from "@/components/desk/Instruments";
import { openMissingCodes } from "@/components/desk/MissingCodes";
import { DEFAULT_LIMITS, type Limits, pctText, signedYuan, type StockFocus, wanText, yuan } from "@/components/desk/data";
import { ActionButton, Empty, ErrorNote, Field, Page, Plate, Readout, inputClass } from "@/components/ui";
import { send, useApi, type Margin, type Position } from "@/lib/api";
import { t } from "@/lib/i18n";

const FocusChart = dynamic(() => import("@/components/desk/FocusChart"), { ssr: false });

type Payload = { as_of: string; total_mv: number; positions: Position[]; margin: Margin; today_pnl: number | null; closed_today: { code: string; name: string; day_pnl: number }[] };
const money = (v: number | null | undefined) => (!v ? undefined : v > 0 ? "var(--up)" : "var(--down)");

/** The ledger: one hairline row per holding, the picked one lit. */
function Ledger({ positions, total, focus, onPick }: { positions: Position[]; total: number; focus: string | null; onPick: (c: string) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-[14px]">
        <thead>
          <tr className="text-left text-[12px] text-ink-3">
            <th className="pb-3 font-[500]">{t("名称")}</th>
            <th className="pb-3 text-right font-[500]">{t("现价")}</th>
            <th className="pb-3 text-right font-[500]">{t("今日")}</th>
            <th className="pb-3 text-right font-[500]">{t("浮盈")}</th>
            <th className="pb-3 text-right font-[500]">{t("市值")}</th>
            <th className="w-[22%] pb-3 pl-8 font-[500]">{t("仓位")}</th>
            <th className="pb-3 text-right font-[500]">{t("持有")}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {positions.map((p) => {
            const on = p.code === focus;
            const share = total ? p.mv / total : 0;
            return (
              <tr
                key={p.code}
                onClick={() => onPick(p.code)}
                className={`cursor-pointer border-t border-line transition-colors ${on ? "bg-surface" : "hover:bg-surface"}`}
                aria-selected={on}
              >
                <td className="relative py-3.5 pl-4">
                  <span className={`absolute inset-y-3 left-0 w-[2px] rounded-full transition-opacity ${on ? "bg-ink opacity-100 shadow-[0_0_10px_#F2F2EE]" : "opacity-0"}`} />
                  <span className="block font-[650]">{p.name}</span>
                  {p.code.startsWith("N:") ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openMissingCodes();
                      }}
                      className="block text-[12px] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink"
                    >
                      {t("缺代码，去补上")}
                    </button>
                  ) : (
                    <span className="block text-[12px] text-ink-3">{p.code}</span>
                  )}
                </td>
                <td className="text-right">{p.price ? p.price.toFixed(2) : "—"}</td>
                <td className="text-right font-[650]" style={{ color: money(p.day_pct) }}>{pctText(p.day_pct)}</td>
                <td className="text-right" style={{ color: money(p.pnl) }}>
                  <span className="block font-[650]">{signedYuan(p.pnl)}</span>
                  <span className="block text-[12px] opacity-80">{pctText(p.pnl_pct, 1)}</span>
                </td>
                <td className="text-right">{wanText(p.mv)}</td>
                <td className="pl-8">
                  <span className="flex items-center gap-3">
                    <span className="h-[2px] flex-1 rounded-full bg-line">
                      <span className="block h-full rounded-full bg-ink" style={{ width: `${share * 100}%` }} />
                    </span>
                    <span className="w-10 text-right text-[12px] text-ink-2">{Math.round(share * 100)}%</span>
                  </span>
                </td>
                <td className="pr-1 text-right text-ink-2">{p.hold_days === null ? "—" : t("{n} 天", { n: p.hold_days })}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The holding in focus: its facts in a row, then its price with your own fills marked. */
function FocusDetail({ p }: { p: Position }) {
  const focus = useApi<StockFocus>(p.code.startsWith("N:") ? null : `/api/stock/${p.code}?days=180`);
  return (
    <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div className="grid grid-cols-2 content-start gap-x-6 gap-y-6">
        <Readout label={t("浮动盈亏")} value={signedYuan(p.pnl)} tone={p.pnl} sub={pctText(p.pnl_pct, 1)} size={30} className="col-span-2" />
        <Readout label={t("今日")} value={p.day_pnl === null ? "—" : signedYuan(p.day_pnl)} tone={p.day_pnl} size={20} />
        <Readout label={t("市值")} value={wanText(p.mv)} size={20} />
        <Readout label={t("成本价")} value={p.avg_cost ? p.avg_cost.toFixed(3) : "—"} size={20} />
        <Readout label={t("持股")} value={yuan(p.qty)} size={20} />
        <Readout label={t("占净资产")} value={p.share_of_net ? `${Math.round(p.share_of_net * 100)}%` : "—"} size={20} />
        <Readout label={t("持有")} value={p.hold_days !== null ? t("{n} 天", { n: p.hold_days }) : "—"} size={20} />
      </div>
      <div className="relative h-[300px] min-w-0">
        {focus.data?.closes.length ? <FocusChart data={focus.data} /> : <div className="grid h-full place-items-center"><Empty>{t("暂无行情")}</Empty></div>}
        <p className="pointer-events-none absolute left-3 top-1 flex gap-4 text-[11px] text-ink-3">
          <span>▲ {t("你的买入")}</span>
          <span>▼ {t("你的卖出")}</span>
          <span>{t("虚线是持仓成本")}</span>
        </p>
      </div>
    </div>
  );
}

/** The two figures every broker app shows; debt and cash are rolled forward from them until typed in again. */
function BrokerFigures({ onSaved }: { onSaved: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ liability: "", ratio: "" });
  return (
    <div className="mt-8">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 text-[13px] text-ink-2 hover:text-ink">
        <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        {t("按券商的数校准")}
      </button>
      {open && (
        <div className="mt-5 grid gap-6 sm:grid-cols-[repeat(2,minmax(0,1fr))_auto] sm:items-end">
          <Field label={t("融资负债")}><input className={inputClass} inputMode="decimal" value={form.liability} onChange={(e) => setForm({ ...form, liability: e.target.value })} /></Field>
          <Field label={t("维持担保比例 %")}><input className={inputClass} inputMode="decimal" value={form.ratio} onChange={(e) => setForm({ ...form, ratio: e.target.value })} /></Field>
          <ActionButton
            onAction={async () => {
              await send("/api/margin/snapshot", "POST", { liability: Number(form.liability), maintenance_ratio: Number(form.ratio) / 100 });
              await onSaved();
              setOpen(false);
            }}
          >
            {t("校准")}
          </ActionButton>
        </div>
      )}
    </div>
  );
}

export default function Positions() {
  const { data, error, mutate } = useApi<Payload>("/api/positions", 60_000);
  const limits = useApi<Limits>("/api/settings").data ?? DEFAULT_LIMITS;
  const positions = useMemo(() => data?.positions ?? [], [data]);
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (!focus && positions.length) setFocus(positions[0].code);
  }, [focus, positions]);
  const m = data?.margin;
  const rate = limits.margin_rate ?? 0;
  const total = data?.total_mv ?? 0;
  // the day's total, as on the home page: it includes stocks sold out today (listed under the holdings)
  const dayPnl = data?.today_pnl ?? positions.reduce((s, p) => s + (p.day_pnl ?? 0), 0);
  const floatPnl = positions.reduce((s, p) => s + p.pnl, 0);
  const picked = positions.find((p) => p.code === focus);
  const boards = useBoards().data;
  const sectors = useMemo(() => {
    const out: Record<string, Sector> = {};
    for (const h of boards?.holdings ?? []) if (h.industry) out[h.code] = { industry: h.industry, pct: h.board?.pct ?? null };
    return out;
  }, [boards]);

  return (
    <>
      <section className="relative h-[460px] overflow-hidden md:h-[560px]">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-5 pt-[max(env(safe-area-inset-top),20px)] md:px-10 md:pt-10">
          <h1 className="text-[44px] font-[760] leading-none tracking-[-0.03em] md:text-[56px]" style={{ fontStretch: "112%" }}>
            {t("持仓")}
          </h1>
          <p className="mt-3 text-[14px] tabular-nums text-ink-2">{t("{n} 只", { n: positions.length })}</p>
        </div>
        {positions.length > 0 && <HoldingOrbit positions={positions} word={wanText(total)} focus={focus} onPick={setFocus} sectors={sectors} />}
      </section>

      <Page className="pt-0 md:pt-0">
        {error && <ErrorNote error={error} />}
        <div className="mb-12 flex flex-wrap gap-x-14 gap-y-6 border-t border-line pt-8">
          <Readout label={t("总市值")} value={wanText(total)} size={40} />
          <Readout label={t("今日盈亏")} value={signedYuan(dayPnl)} tone={dayPnl} size={40} />
          <Readout label={t("浮动盈亏")} value={signedYuan(floatPnl)} tone={floatPnl} size={40} />
        </div>

        <div className="flex flex-col gap-14">
          {picked && (
            <Plate label={<>{picked.name} <span className="ml-1 text-[13px] font-[500] text-ink-3">{picked.code}</span></>}>
              <FocusDetail p={picked} />
            </Plate>
          )}

          <Plate label={t("清单")}>
            {positions.length ? <Ledger positions={positions} total={total} focus={focus} onPick={setFocus} /> : <Empty>{t("暂无持仓")}</Empty>}
            {data?.closed_today.length ? (
              <p className="mt-4 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t border-line pt-4 text-[13px] tabular-nums">
                <span className="text-ink-3">{t("今天清仓")}</span>
                {data.closed_today.map((c) => (
                  <span key={c.code}>
                    {c.name} <span style={{ color: money(c.day_pnl) }}>{signedYuan(c.day_pnl)}</span>
                  </span>
                ))}
              </p>
            ) : null}
          </Plate>

          <Plate
            label={t("两融")}
            help={
              m?.source === "manual"
                ? t("按 {d} 填的券商数，之后的成交推算：当天净买入算融资，净卖出留作现金。", { d: m.as_of ?? "" })
                : t("负债取自投资账本的账户快照（{d}），它常比成交晚几天，按券商的数校准一次更准。", { d: m?.as_of ?? t("无") })
            }
            side
          >
            <div className="grid grid-cols-2 gap-x-8 gap-y-7 md:grid-cols-4">
              <Readout label={t("净资产")} value={wanText(m?.net_asset ?? 0)} size={28} />
              <Readout label={t("融资负债")} value={wanText(m?.liability ?? 0)} size={28} sub={m?.rolled_days ? t("之后推算了 {n} 天的成交", { n: m.rolled_days }) : undefined} />
              <Readout label={t("杠杆")} value={m?.leverage ? `${m.leverage.toFixed(2)}×` : "—"} size={28} />
              <Readout label={t("维持担保比例")} value={m?.maintenance_ratio ? `${(m.maintenance_ratio * 100).toFixed(1)}%` : "—"} size={28} />
              {rate > 0 && m?.liability ? <Readout label={t("每天利息")} value={yuan((m.liability * rate) / 360)} size={28} sub={t("年利率 {r}%", { r: +(rate * 100).toFixed(2) })} /> : null}
              {m?.interest_paid ? <Readout label={t("已付利息")} value={wanText(m.interest_paid)} size={28} /> : null}
            </div>
            <div className="mt-8 max-w-[560px]">
              <MarginRuler margin={m} mv={total} limits={limits} />
            </div>
            <BrokerFigures onSaved={mutate} />
          </Plate>
        </div>
      </Page>
    </>
  );
}
