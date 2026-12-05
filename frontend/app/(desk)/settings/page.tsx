"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_LIMITS, dropToRatio, type Limits, yuan } from "@/components/desk/data";
import { openMissingCodes, type MissingCode } from "@/components/desk/MissingCodes";
import { ModelPlate, PushPlate, SignalPlate, TzzbRow } from "@/components/settings/Connections";
import { Dot, Folded, Row } from "@/components/settings/parts";
import { ActionButton, inputClass, Page, PageHead, Plate, Segmented } from "@/components/ui";
import { send, useApi, type Margin } from "@/lib/api";
import { applyColorConvention, type ColorConvention } from "@/lib/lab";
import { type Lang, msg, setLang, t, useLang } from "@/lib/i18n";

/** Drop zone drawn as an aperture: a dark disc with a thin ring of light that brightens when a file is over it. */
function Aperture({ onFiles }: { onFiles: (f: FileList | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <button
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          onFiles(e.dataTransfer.files);
        }}
        onClick={() => ref.current?.click()}
        className="group relative grid size-[240px] shrink-0 place-items-center rounded-full"
        aria-label={t("选择或拖入交割单文件")}
      >
        <span
          className="absolute inset-0 rounded-full transition-all duration-500"
          style={{
            background: "radial-gradient(circle at 50% 50%, #000 58%, rgba(242,242,238,.05) 66%, transparent 71%)",
            boxShadow: over
              ? "0 0 0 1px rgba(242,242,238,.9), 0 0 50px 6px rgba(242,242,238,.35), inset 0 0 40px rgba(242,242,238,.25)"
              : "0 0 0 1px rgba(242,242,238,.22), 0 -18px 50px -24px rgba(242,242,238,.6)",
          }}
        />
        <span className="absolute inset-[18px] rounded-full border border-dashed border-line-2 transition-transform duration-[2s] group-hover:rotate-45" />
        <span className="relative text-center">
          <span className="block text-[17px] font-[650]">{over ? t("松手导入") : t("拖进来")}</span>
          <span className="mt-1 block text-[12px] text-ink-3">{t("或点击选择文件")}</span>
        </span>
      </button>
      <input ref={ref} type="file" multiple accept=".xls,.csv,.txt,.json" className="hidden" onChange={(e) => onFiles(e.target.files)} />
    </>
  );
}

/** The user's own limits: the daily loss cap (also the push rule) and the broker's margin lines, with what each means today. */
function LimitsPlate() {
  const { data, mutate } = useApi<Limits>("/api/settings");
  const margin = useApi<{ margin: Margin; total_mv: number }>("/api/positions").data;
  const [form, setForm] = useState({ loss: "", warn: "", call: "", rate: "" });
  useEffect(() => {
    if (data)
      setForm({
        loss: (data.daily_loss_pct * 100).toString(),
        warn: Math.round(data.margin_warn * 100).toString(),
        call: Math.round(data.margin_call * 100).toString(),
        rate: data.margin_rate ? (+(data.margin_rate * 100).toFixed(3)).toString() : "",
      });
  }, [data]);
  const net = margin?.margin.net_asset ?? 0;
  const lossYuan = (net * (Number(form.loss) || 0)) / 100;
  const warnDrop = dropToRatio(margin?.margin, margin?.total_mv ?? 0, (Number(form.warn) || DEFAULT_LIMITS.margin_warn * 100) / 100);
  const rateDay = ((margin?.margin.liability ?? 0) * (Number(form.rate) || 0)) / 100 / 360;
  const callDrop = dropToRatio(margin?.margin, margin?.total_mv ?? 0, (Number(form.call) || DEFAULT_LIMITS.margin_call * 100) / 100);
  const field = (key: "loss" | "warn" | "call" | "rate", unit: string) => (
    <span className="relative block max-w-[280px]">
      <input className={inputClass} inputMode="decimal" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      <span className="pointer-events-none absolute bottom-2.5 right-0 text-[14px] text-ink-3">{unit}</span>
    </span>
  );

  return (
    <Plate label={t("额度与两融")} help={t("日亏损上限和两融警戒线就是提醒页那两条推送线，两边改的是同一个数。平仓线按券商规定填。")}>
      <Row title={t("日亏损上限")} note={net ? t("按今天净资产约 {v} 元", { v: yuan(lossYuan) }) : undefined}>
        {field("loss", t("% 净资产"))}
      </Row>
      <Row title={t("两融警戒线")} note={warnDrop !== null ? t("持仓再跌 {p}% 会碰到", { p: (warnDrop * 100).toFixed(1) }) : undefined}>
        {field("warn", "%")}
      </Row>
      <Row title={t("两融平仓线")} note={callDrop !== null ? t("持仓再跌 {p}% 会碰到", { p: (callDrop * 100).toFixed(1) }) : undefined}>
        {field("call", "%")}
      </Row>
      <Row
        title={t("融资年利率")}
        note={rateDay ? t("按现在的负债每天约 {v} 元", { v: yuan(rateDay) }) : undefined}
        action={
          <ActionButton
            onAction={async () => {
              await send("/api/settings", "PUT", {
                daily_loss_pct: Number(form.loss) / 100,
                margin_warn: Number(form.warn) / 100,
                margin_call: Number(form.call) / 100,
                margin_rate: (Number(form.rate) || 0) / 100,
              });
              await mutate();
            }}
          >
            {t("保存")}
          </ActionButton>
        }
      >
        {field("rate", "%")}
      </Row>
    </Plate>
  );
}

type RuleKey = "risk" | "cool" | "days" | "stop" | "single" | "singleWeak" | "totalWeak" | "crowdBoard" | "crowdMargin";
const RULE_FIELDS: [RuleKey, keyof Limits, number][] = [
  ["risk", "risk_per_trade", 100],
  ["cool", "dd_cool", 100],
  ["days", "cool_days", 1],
  ["stop", "dd_stop", 100],
  ["single", "cap_single", 100],
  ["singleWeak", "cap_single_weak", 100],
  ["totalWeak", "cap_total_weak", 100],
  ["crowdBoard", "crowd_board_gain", 100],
  ["crowdMargin", "crowd_margin_pct", 100],
];

/** The user's own trading rules: single-trade risk (sizes the plan cards), the drawdown tiers (the banner on
 *  the home page) and position caps (the weak-market ones apply when the market page's environment card says so). */
function RulesPlate() {
  const { data, mutate } = useApi<Limits>("/api/settings");
  const net = useApi<{ margin: Margin }>("/api/positions").data?.margin.net_asset ?? 0;
  const [form, setForm] = useState<Record<RuleKey, string>>({ risk: "", cool: "", days: "", stop: "", single: "", singleWeak: "", totalWeak: "", crowdBoard: "", crowdMargin: "" });
  useEffect(() => {
    if (data) setForm(Object.fromEntries(RULE_FIELDS.map(([k, key, mul]) => [k, (+((Number(data[key]) || 0) * mul).toFixed(2)).toString()])) as Record<RuleKey, string>);
  }, [data]);
  const field = (key: RuleKey, unit: string, wide = 280) => (
    <span className="relative block" style={{ maxWidth: wide }}>
      <input className={inputClass} inputMode="decimal" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      <span className="pointer-events-none absolute bottom-2.5 right-0 text-[14px] text-ink-3">{unit}</span>
    </span>
  );
  const riskYuan = (net * (Number(form.risk) || 0)) / 100;
  return (
    <Plate
      label={t("我的规则")}
      help={t("这些规则只用来提醒，不会拦任何操作。单笔风险决定计划卡算出的买入股数：止损出局最多亏这么多。净资产从高点回撤到冷静线，进入冷静期：提醒不入金、不补仓，计划卡的单笔风险减半；回撤到只减不加线，提醒只减不加，回到冷静线以内解除。回撤按单位净值算，入金不会把它填平。冷静线和单只上限也是提醒页的两条推送线，在那里关掉就不再提醒。市场环境偏弱时改用弱势的两个上限。拥挤度：计划卡里的股票所在板块近 3 个月涨幅超过第一个数、或者融资余额在近 1 年里的分位超过第二个数、或者近 5 个交易日龙虎榜上机构净卖出，就亮起提醒。")}
    >
      <Row title={t("单笔风险")} note={net ? t("按今天净资产约 {v} 元", { v: yuan(riskYuan) }) : undefined}>
        {field("risk", t("% 净资产"))}
      </Row>
      <Row title={t("冷静期")}>
        <span className="flex max-w-[280px] gap-4">
          {field("cool", t("% 回撤"), 140)}
          {field("days", t("交易日"), 140)}
        </span>
      </Row>
      <Row title={t("只减不加")}>{field("stop", t("% 回撤"))}</Row>
      <Row title={t("单只上限")}>{field("single", t("% 净资产"))}</Row>
      <Row title={t("拥挤度")}>
        <span className="flex max-w-[280px] gap-4">
          {field("crowdBoard", t("% 板块 3 月涨幅"), 140)}
          {field("crowdMargin", t("% 融资分位"), 140)}
        </span>
      </Row>
      <Row
        title={t("环境偏弱时")}
        action={
          <ActionButton
            onAction={async () => {
              await send("/api/settings", "PUT", Object.fromEntries(RULE_FIELDS.map(([k, key, mul]) => [key, Number(form[k]) / mul])));
              await mutate();
            }}
          >
            {t("保存")}
          </ActionButton>
        }
      >
        <span className="flex max-w-[280px] gap-4">
          {field("singleWeak", t("% 单只"), 140)}
          {field("totalWeak", t("% 总仓位"), 140)}
        </span>
      </Row>
    </Plate>
  );
}

const LANGS: { value: Lang; label: string }[] = [{ value: "zh", label: "中文" }, { value: "en", label: "English" }]; // i18n-ignore: each language names itself

/** How the desk looks: gain/loss colours and the interface language. Stock, industry and data-source
 *  names, and texts the backend writes (reviews, alerts, the weekly report), stay as they are. */
function DisplayPlate() {
  const { data, mutate } = useApi<Limits & { color_convention?: ColorConvention }>("/api/settings");
  const conv = data?.color_convention ?? "cn";
  const lang = useLang();
  const pick = async (c: ColorConvention) => {
    applyColorConvention(c);
    await send("/api/settings", "PUT", { color_convention: c });
    await mutate();
  };
  return (
    <Plate label={t("显示")}>
      <Row title={t("涨跌颜色")}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Segmented value={conv} onChange={pick} options={[{ value: "cn", label: t("红涨绿跌（A 股）") }, { value: "intl", label: t("绿涨红跌（国际）") }]} />
          <p className="flex gap-4 text-[16px] font-[700] tabular-nums">
            <span className="text-up">+2.35%</span>
            <span className="text-down">−1.80%</span>
          </p>
        </div>
      </Row>
      <Row title={t("界面语言")}>
        <Segmented value={lang} onChange={setLang} options={LANGS} />
      </Row>
    </Plate>
  );
}

type SourceState = { name: string; ok_at: string | null; error: string | null; paused: boolean };

/** Words in data-source status names (market/provider.status: "<feed> <site>"). */
const SITE_WORD: Record<string, string> = { 东方财富: msg("东方财富"), 腾讯: msg("腾讯"), 新浪: msg("新浪"), 大盘: msg("大盘"), 涨跌分布: msg("涨跌分布"), 涨跌停池: msg("涨跌停池"), 板块: msg("板块"), 板块历史: msg("板块历史"), 所属行业: msg("所属行业") }; // i18n-ignore
const siteName = (n: string) => n.split(" ").map((w) => (SITE_WORD[w] ? t(SITE_WORD[w]) : w)).join(" ");

type MarketStatus = {
  sources: { daily?: SourceState[]; quotes?: SourceState[]; market?: SourceState[] };
  held: number;
  with_history: number;
  missing: string[];
  refresh: { running: boolean; last_done: string | null };
};

/** One line per feed: the site that answered last, and the ones ahead of it that are failing. Sites never
 *  needed (a backup while the first choice works) are left out. Market feeds are named "<feed> <site>". */
function inUse(list: SourceState[]): { feed: string; site: SourceState | null; failed: SourceState[] }[] {
  const feeds = new Map<string, SourceState[]>();
  for (const s of list) {
    const feed = s.name.includes(" ") ? s.name.slice(0, s.name.lastIndexOf(" ")) : "";
    feeds.set(feed, [...(feeds.get(feed) ?? []), s]);
  }
  const out: { feed: string; site: SourceState | null; failed: SourceState[] }[] = [];
  for (const [feed, sites] of feeds) {
    const working = sites.filter((s) => s.ok_at && !s.error).sort((a, b) => b.ok_at!.localeCompare(a.ok_at!))[0] ?? null;
    const failed = sites.filter((s) => s.error);
    if (working || failed.length) out.push({ feed, site: working, failed: working ? failed : failed.slice(0, 1) });
  }
  return out;
}

/** Where this program's source lives. A modified copy run for other people should point this at its own source (AGPL-3.0, section 13). */
const SOURCE_URL = "https://github.com/shunzhe1121/antares-trading-desk";

/** Deletes imported trades and what was worked out from them; asks once more before doing it. */
function ClearRow() {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <Row
      title={t("清空交易数据")}
      note={t("删掉导入的成交、资产快照、复盘和提醒记录；规则、计划卡和设置保留")}
      action={
        asking ? (
          <>
            <button onClick={() => setAsking(false)} className="px-2 text-[13px] text-ink-3 hover:text-ink">
              {t("取消")}
            </button>
            <ActionButton
              onAction={async () => {
                const r = await send<Record<string, number>>("/api/data/clear", "POST", { confirm: "清空" }); // i18n-ignore: the server's confirmation word
                setAsking(false);
                setDone(t("已删除 {n} 笔成交", { n: r.trades ?? 0 }));
              }}
            >
              {t("确认清空")}
            </ActionButton>
          </>
        ) : (
          <ActionButton variant="ghost" onAction={async () => setAsking(true)}>
            {t("清空")}
          </ActionButton>
        )
      }
    >
      {asking ? <p className="lit text-[13px] font-[650]">{t("删除后不能恢复，交割单可以重新导入")}</p> : done && <p className="text-[13px] text-ink-2">{done}</p>}
    </Row>
  );
}

/** Where prices come from and whether each site is answering, plus the jobs you can run by hand. */
function DataPlate() {
  const { data, mutate } = useApi<MarketStatus>("/api/market/status", 10_000);
  const [weekly, setWeekly] = useState("");
  const sources = (list?: SourceState[]) => (
    <ul className="flex flex-col gap-2 text-[13px]">
      {inUse(list ?? []).map(({ feed, site, failed }) => (
        <li key={feed} className="flex flex-wrap items-center gap-x-2">
          <Dot on={!!site} />
          <span>{siteName((site ?? failed[0]).name)}</span>
          <span className="text-ink-3">{site?.ok_at ? t("正常 {at}", { at: site.ok_at.slice(11, 16) }) : t("连不上")}</span>
          {site && failed.length > 0 && <span className="text-ink-3">· {t("{sites}连不上，已换用", { sites: failed.map((f) => siteName(f.name.split(" ").pop()!)).join(t("、")) })}</span>}
        </li>
      ))}
      {!list?.length && <li className="text-ink-3">{t("没有联网行情（离线模式）")}</li>}
    </ul>
  );
  return (
    <Plate label={t("行情与数据")}>
      <Row title={t("日线")}>{sources(data?.sources.daily)}</Row>
      <Row title={t("实时价")}>{sources(data?.sources.quotes)}</Row>
      <Row title={t("大盘与板块")}>{sources(data?.sources.market)}</Row>
      <Row
        title={t("持仓日线")}
        action={
          <ActionButton
            variant="tinted"
            onAction={async () => {
              await send("/api/prices/refresh", "POST");
              await mutate();
            }}
          >
            {t("立即更新行情")}
          </ActionButton>
        }
      >
        <p className="text-[13px] leading-6 text-ink-2">
          {data ? (data.missing.length ? t("持仓 {n} 只，缺日线 {m} 只：{names}。缺的不计入当天盈亏。", { n: data.held, m: data.missing.length, names: data.missing.join(t("、")) }) : t("持仓 {n} 只，日线都齐了。", { n: data.held })) : t("读取中…")}
          {data?.refresh.running && t(" 正在后台更新行情…")}
        </p>
      </Row>
      <div className="border-t border-line py-5">
      <Folded done summary={t("同步收件文件夹、检查提醒、预览周报、清空交易数据")} openLabel={t("展开")}>
      <Row title={t("扫描收件文件夹")} note={t("本机部署时，导入放进收件文件夹的文件")} action={<ActionButton variant="tinted" onAction={() => send("/api/sync", "POST")}>{t("同步")}</ActionButton>} />
      <Row title={t("检查提醒规则")} note={t("越线的会推送")} action={<ActionButton variant="tinted" onAction={() => send("/api/alerts/check", "POST")}>{t("检查")}</ActionButton>} />
      <Row
        title={t("本周周报")}
        note={t("周五推送的内容")}
        action={
          <ActionButton variant="tinted" onAction={async () => setWeekly((await send<{ text: string }>("/api/weekly", "GET")).text)}>
            {t("预览")}
          </ActionButton>
        }
      >
        {weekly && <pre className="whitespace-pre-wrap rounded-[14px] border border-line-2 p-5 font-sans text-[14px] leading-7 tabular-nums">{weekly}</pre>}
      </Row>
      <ClearRow />
      </Folded>
      </div>
    </Plate>
  );
}

export default function Settings() {
  const [log, setLog] = useState<string[]>([]);

  const upload = async (files: FileList | null) => {
    if (!files) return;
    let missing = 0;
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append("file", f);
      try {
        const r = await send<{ received: number; added: number; skipped: number; missing: MissingCode[] }>("/api/import", "POST", fd);
        setLog((l) => [t("{file}：读到 {r} 条，新增 {a}，重复跳过 {s}", { file: f.name, r: r.received, a: r.added, s: r.skipped }), ...l]);
        missing = r.missing?.length ?? 0;
      } catch (e) {
        setLog((l) => [`${f.name}: ${(e as Error).message}`, ...l]);
      }
    }
    if (missing) openMissingCodes(); // ask for the codes now, not somewhere further down this page
  };

  // In the order a new user sets things up: data in, own limits, where alerts go, the model, then looks and upkeep.
  return (
    <Page>
      <PageHead title={t("设置")} />
      {/* Two columns on wide screens, filled top to bottom; a group never splits across them. */}
      <div className="gap-x-16 xl:columns-2 [&>*]:mb-16 [&>*]:break-inside-avoid">
        <Plate label={t("导入成交")} help={t("拖入券商导出的 .xls / .csv，或连上同花顺投资账本自动同步。两边有重复的成交会自动跳过。")}>
          <div className="flex flex-wrap items-center gap-10">
            <Aperture onFiles={upload} />
            <div className="min-w-[240px] flex-1">
              {log.length ? (
                <ul className="flex flex-col">
                  {log.map((l, i) => (
                    <li key={i} className="border-t border-line py-2.5 text-[13px] text-ink-2 first:border-0 first:pt-0">
                      {l}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-ink-3">{t("还没有导入记录")}</p>
              )}
            </div>
          </div>
          <div className="mt-8 border-t border-line pt-5">
            <TzzbRow />
          </div>
        </Plate>
        <LimitsPlate />
        <RulesPlate />
        <PushPlate />
        <ModelPlate />
        <DisplayPlate />
        <DataPlate />
        <SignalPlate />
      </div>
      {/* Like a site's footer: who made it and where the source is (AGPL-3.0 asks for that link). */}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 text-[12px] text-ink-3">
        <span>Antares Trading Desk · AGPL-3.0</span>
        <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
          {t("源代码")} · GitHub ↗
        </a>
      </footer>
    </Page>
  );
}
