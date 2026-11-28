import { msg, t } from "./i18n";

/** Fill tags as engine/review.fill_tags writes them: every tag starts with one of these words, some with a
 *  detail after it ("补仓（比成本低 5%）"). The words are data from the backend; the labels are for display. */
const FILL_TAGS: Record<string, string> = { 新开仓: msg("新开仓"), 补仓: msg("补仓"), 加仓: msg("加仓"), 高位买入: msg("高位买入"), 没有计划卡: msg("没有计划卡"), 卖出盈利: msg("卖出盈利"), 卖出亏损: msg("卖出亏损"), 清仓: msg("清仓") }; // i18n-ignore

/** The habits counted per round and priced (engine/review.HABIT_TAGS); also the archive's ?tag= values. */
export const HABIT_TAGS = ["补仓", "高位买入", "没有计划卡"] as const; // i18n-ignore
export type HabitTag = (typeof HABIT_TAGS)[number];

export const tagKey = (tag: string) => Object.keys(FILL_TAGS).find((k) => tag.startsWith(k)) ?? null;

/** A tag's word in the interface language, without the detail. */
export const tagLabel = (tag: string) => {
  const k = tagKey(tag);
  return k ? t(FILL_TAGS[k]) : tag;
};
