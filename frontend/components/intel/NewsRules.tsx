"use client";

import { useState } from "react";
import { ActionButton, Switch } from "@/components/ui";
import { send, useApi, type Rule } from "@/lib/api";
import { t } from "@/lib/i18n";

/** Push rules that fire per news item rather than once a day (alerts/rules.news_alerts). */
export const NEWS_KINDS = ["NEWS_KEYWORD", "NEWS_HOLDING"];

/**
 * The user's news rules in one place: the "holdings mentioned" switch and the keywords. Shown on the alerts
 * page and beside the news timeline; both are the same rules (/api/rules).
 */
export default function NewsRules({ compact = false }: { compact?: boolean }) {
  const { data, mutate } = useApi<{ rules: Rule[] }>("/api/rules");
  const [word, setWord] = useState("");
  const rules = data?.rules ?? [];
  const holding = rules.find((r) => r.kind === "NEWS_HOLDING");
  const words = rules.filter((r) => r.kind === "NEWS_KEYWORD");
  const patch = async (r: Rule, enabled: boolean) => {
    await send(`/api/rules/${r.id}`, "PATCH", { kind: r.kind, code: r.code, threshold: r.threshold, note: r.note, enabled });
    await mutate();
  };
  const add = async () => {
    if (!word.trim()) return;
    await send("/api/rules", "POST", { kind: "NEWS_KEYWORD", note: word.trim() });
    setWord("");
    await mutate();
  };
  return (
    <div className={compact ? "space-y-3" : "space-y-5"}>
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px] font-[650]">{t("提到我持有的股票")}</span>
        {holding ? (
          <Switch on={holding.enabled} onChange={(v) => patch(holding, v)} label={t("提到我持有的股票")} />
        ) : (
          <ActionButton
            onAction={async () => {
              await send("/api/rules", "POST", { kind: "NEWS_HOLDING" });
              await mutate();
            }}
          >
            {t("加回")}
          </ActionButton>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {words.map((r) => (
          <span key={r.id} className={`flex items-center gap-1.5 rounded-full border border-line-2 py-1 pl-3 pr-1.5 text-[13px] ${r.enabled ? "" : "opacity-40"}`}>
            <button onClick={() => patch(r, !r.enabled)} title={r.enabled ? t("暂停") : t("恢复")}>
              {r.note}
            </button>
            <button
              aria-label={t("删除 {w}", { w: r.note })}
              className="grid size-5 place-items-center rounded-full text-ink-3 hover:bg-ink/10 hover:text-ink"
              onClick={async () => {
                await send(`/api/rules/${r.id}`, "DELETE");
                await mutate();
              }}
            >
              ×
            </button>
          </span>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            value={word}
            maxLength={40}
            onChange={(e) => setWord(e.target.value)}
            placeholder={t("加关键词")}
            className="w-[140px] border-b border-line-2 bg-transparent py-1 text-[13px] outline-none placeholder:text-ink-3 focus:border-ink"
          />
        </form>
      </div>
    </div>
  );
}
