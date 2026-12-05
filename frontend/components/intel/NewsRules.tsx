"use client";

import { useState } from "react";
import { ActionButton, Switch } from "@/components/ui";
import { send, useApi, type KeywordCount, type Rule } from "@/lib/api";
import { t } from "@/lib/i18n";

/** Push rules that fire per batch of new items (alerts/rules.news_alerts / move_alerts), not once a day. */
export const BATCH_KINDS = ["NEWS_KEYWORD", "NEWS_HOLDING", "MOVE_HOLDING"];

/** People and topics worth one click when no keyword is set yet: names that move markets when they speak. */
const SUGGESTED = ["马斯克", "黄仁勋", "特朗普", "鲍威尔"]; // i18n-ignore: matched against Chinese news, not shown translated

/**
 * The user's per-item reminders in one place: news mentioning a holding, intraday moves of a holding, and
 * keywords (people or topics) with how often each came up. Shown on the alerts page and the intel page; both
 * are the same rules (/api/rules). `onPick` searches the news for a keyword.
 */
export default function NewsRules({ compact = false, onPick }: { compact?: boolean; onPick?: (word: string) => void }) {
  const rules = useApi<{ rules: Rule[] }>("/api/rules");
  const counts = useApi<KeywordCount[]>("/api/intel/keywords", 120_000);
  const [word, setWord] = useState("");
  const list = rules.data?.rules ?? [];
  const refresh = () => Promise.all([rules.mutate(), counts.mutate()]);
  const patch = async (r: Rule | KeywordCount, enabled: boolean) => {
    const full = list.find((x) => x.id === r.id);
    if (!full) return;
    await send(`/api/rules/${full.id}`, "PATCH", { kind: full.kind, code: full.code, threshold: full.threshold, note: full.note, enabled });
    await refresh();
  };
  const add = async (w: string) => {
    if (!w.trim()) return;
    await send("/api/rules", "POST", { kind: "NEWS_KEYWORD", note: w.trim() });
    setWord("");
    await refresh();
  };
  const toggle = (kind: string, label: string) => {
    const r = list.find((x) => x.kind === kind);
    return (
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px] font-[650]">{label}</span>
        {r ? (
          <Switch on={r.enabled} onChange={(v) => patch(r, v)} label={label} />
        ) : (
          <ActionButton onAction={async () => { await send("/api/rules", "POST", { kind }); await refresh(); }}>{t("加回")}</ActionButton>
        )}
      </div>
    );
  };
  const words = counts.data ?? [];
  return (
    <div className={compact ? "space-y-3" : "space-y-5"}>
      {toggle("NEWS_HOLDING", t("快讯提到我持有的股票"))}
      {toggle("MOVE_HOLDING", t("我持有的股票盘口异动"))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {words.map((r) => (
          <span key={r.id} className={`flex items-center gap-1 rounded-full border border-line-2 py-1 pl-3 pr-1.5 text-[13px] ${r.enabled ? "" : "opacity-40"}`}>
            <button onClick={() => (onPick ? onPick(r.word) : patch(r, !r.enabled))} title={onPick ? t("在快讯里搜") : r.enabled ? t("暂停") : t("恢复")}>
              {r.word}
            </button>
            <span className="tabular-nums text-ink-3" title={t("24 小时 / 7 天里提到的条数")}>{r.day}/{r.week}</span>
            {onPick && (
              <button onClick={() => patch(r, !r.enabled)} className="px-1 text-[11px] text-ink-3 hover:text-ink" title={r.enabled ? t("暂停推送") : t("恢复推送")}>
                {r.enabled ? t("推送") : t("不推")}
              </button>
            )}
            <button
              aria-label={t("删除 {w}", { w: r.word })}
              className="grid size-5 place-items-center rounded-full text-ink-3 hover:bg-ink/10 hover:text-ink"
              onClick={async () => {
                await send(`/api/rules/${r.id}`, "DELETE");
                await refresh();
              }}
            >
              ×
            </button>
          </span>
        ))}
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); add(word); }}>
          <input value={word} maxLength={40} onChange={(e) => setWord(e.target.value)} placeholder={t("加关键词或人物")}
            className="w-[140px] border-b border-line-2 bg-transparent py-1 text-[13px] outline-none placeholder:text-ink-3 focus:border-ink" />
        </form>
      </div>
      {!words.length && counts.data && (
        <p className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-ink-3">{t("常有人关注")}</span>
          {SUGGESTED.map((w) => (
            <button key={w} onClick={() => add(w)} className="rounded-full border border-dashed border-line-2 px-2.5 py-0.5 text-ink-2 hover:text-ink">+ {w}</button>
          ))}
        </p>
      )}
    </div>
  );
}
