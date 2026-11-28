"use client";

/* The close-of-day review: written after the close (by the configured model, or from rules), one per day.
   It describes the day against the user's own rules and ends with questions; it never says what to do. */
import type { ReactNode } from "react";
import { ActionButton, Readout } from "@/components/ui";
import { send, useApi, type DailyReview, type ReviewIndex } from "@/lib/api";
import { signed } from "@/lib/format";
import { dateText, t } from "@/lib/i18n";
import { HABIT_TAGS, type HabitTag, tagKey } from "@/lib/tags";


const todayIso = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** The review text uses three shapes only: "### heading", "- item" and plain lines. */
function Text({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      out.push(
        <ul key={`u${out.length}`} className="mt-2 space-y-1.5">
          {list.map((l, i) => {
            const [head, tags] = l.split(/：(?=[^：]*$)/);
            return (
              <li key={i} className="relative pl-4 before:absolute before:left-0 before:top-[0.7em] before:size-[4px] before:rounded-full before:bg-ink-3">
                {tags ? (
                  <>
                    {head}
                    <span className="text-ink-2">：{tags}</span>
                  </>
                ) : (
                  l
                )}
              </li>
            );
          })}
        </ul>,
      );
      list = [];
    }
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      flush();
      out.push(
        <h3 key={`h${out.length}`} className="mt-7 text-[13px] font-[700] text-ink-2 first:mt-0">
          {line.replace(/^#+\s*/, "")}
        </h3>,
      );
    } else if (/^[-*·]\s/.test(line)) {
      list.push(line.replace(/^[-*·]\s+/, ""));
    } else {
      flush();
      out.push(
        <p key={`p${out.length}`} className="mt-2">
          {line.replace(/\*\*/g, "")}
        </p>,
      );
    }
  }
  flush();
  return <div className="max-w-[68ch] text-[14px] leading-7">{out}</div>;
}

/** The review of `day` (picked on the P&L calendar), or a button to write it. */
export default function CloseReview({ day, onDay }: { day: string | null; onDay: (day: string) => void }) {
  const { data: index, mutate: reload } = useApi<ReviewIndex>("/api/reviews");
  const today = todayIso();
  const target = day ?? today;
  const has = !!index?.items.some((i) => i.day === target);
  const { data: r, mutate } = useApi<DailyReview>(has ? `/api/reviews/${target}` : null);
  const fills = r?.facts.fills ?? [];
  const count = (key: HabitTag) => fills.filter((f) => f.tags.some((tag) => tagKey(tag) === key)).length;

  const write = async () => {
    await send(`/api/reviews/${target}`, "POST");
    onDay(target);
    await Promise.all([reload(), mutate()]);
  };
  const label = target === today ? (has ? t("重写今天的复盘") : t("写今天的复盘")) : has ? t("重写这一天") : t("写这一天的复盘");

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="min-w-0">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] font-[650] tabular-nums text-ink-2">{dateText(new Date(target + "T00:00:00"), { year: "numeric", month: "long", day: "numeric", weekday: "short" })}</p>
          <ActionButton variant="tinted" className="h-8 px-4 text-[12px]" onAction={write}>
            {label}
          </ActionButton>
        </div>
        {!index ? null : !has ? (
          <p className="text-[13px] text-ink-3">{t("这一天还没有复盘")}</p>
        ) : r ? (
          <Text text={r.text} />
        ) : (
          <div className="h-[220px] animate-pulse rounded-[12px] bg-surface" />
        )}
      </div>
      <aside className="space-y-6 lg:border-l lg:border-line lg:pl-8">
        {r && (
          <>
            <Readout label={t("{day} 盈亏", { day: r.day })} value={signed(r.facts.pnl)} tone={r.facts.pnl} size={28} />
            <dl className="grid grid-cols-3 gap-3 text-[12px] lg:grid-cols-1">
              <div>
                <dt className="text-ink-3">{t("成交")}</dt>
                <dd className="readout mt-0.5 text-[18px]">{fills.length}</dd>
              </div>
              <div>
                <dt className="text-ink-3">{t("补仓 / 高位买入 / 没计划")}</dt>
                <dd className="readout mt-0.5 text-[18px]">
                  {HABIT_TAGS.map(count).join(" / ")}
                </dd>
              </div>
              <div>
                <dt className="text-ink-3">{t("触发的提醒")}</dt>
                <dd className="readout mt-0.5 text-[18px]">{r.facts.alerts.length}</dd>
              </div>
            </dl>
            <p className="text-[11px] leading-5 text-ink-3">
              {r.source === "ai" ? r.model : t("规则生成")}
              {r.note && <span className="mt-1 block text-ink-2">{r.note}</span>}
            </p>
          </>
        )}
      </aside>
    </div>
  );
}
