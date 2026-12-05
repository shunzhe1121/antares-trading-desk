import { useSyncExternalStore } from "react";
import { EN } from "./en";

/**
 * Chinese / English switch.
 *
 * The Chinese text in the code is the key: `t("今日")` returns "Today" in English and the
 * Chinese itself otherwise, so a missing translation shows Chinese instead of breaking.
 * `{name}` placeholders are filled from `vars` in both languages.
 *
 * The language lives in this module, not in React state. The desk layout keys its whole
 * subtree on `useLang()`, so switching remounts the pages and every `t()` reads the new
 * value. Strings kept in module-level constants are marked with `msg()` and passed through
 * `t()` where they render. `npm run check:i18n` fails on Chinese outside `t()` / `msg()` and
 * on keys missing from the dictionary.
 */
export type Lang = "zh" | "en";

const STORE_KEY = "antares.lang";
let current: Lang = "zh";
const listeners = new Set<() => void>();

export const getLang = () => current;

export function setLang(next: Lang) {
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(STORE_KEY, next);
  } catch {}
  document.documentElement.lang = next === "en" ? "en" : "zh-CN";
  listeners.forEach((f) => f());
}

/** Apply the saved language. Called once after mount, so the server render and hydration stay Chinese. */
export function restoreLang() {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === "en" || saved === "zh") setLang(saved);
  } catch {}
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};

export const useLang = () => useSyncExternalStore(subscribe, getLang, () => "zh" as Lang);

export function t(zh: string, vars?: Record<string, string | number>): string {
  const s = current === "en" ? (EN[zh] ?? zh) : zh;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Marks text kept in a constant for translation at render time: `t(item.label)`. */
export const msg = (zh: string) => zh;

export const numLocale = () => (current === "en" ? "en-US" : "zh-CN");

/** Big money amounts: "12.34 万" in Chinese, "123.4K" / "1.23M" in English. */
export function bigUnit(v: number, gap = " "): string {
  const a = Math.abs(v);
  if (current === "en") {
    if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
    return Math.round(v).toLocaleString("en-US");
  }
  return a >= 1e4 ? `${(v / 1e4).toFixed(2)}${gap}万` : Math.round(v).toLocaleString("zh-CN"); // i18n-ignore
}

/** Axis labels: one decimal, no space. */
export function shortUnit(v: number): string {
  const a = Math.abs(v);
  if (current === "en") return a >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : a >= 1e4 ? `${(v / 1e3).toFixed(0)}K` : String(Math.round(v));
  return a >= 1e4 ? `${(v / 1e4).toFixed(1)}万` : String(Math.round(v)); // i18n-ignore
}

/** Market turnover: "2.03 万亿" / "9,312 亿", or "2.03T" / "931.2B". */
export function turnover(v: number): string {
  if (current === "en") return v >= 1e12 ? `${(v / 1e12).toFixed(2)}T` : `${(v / 1e9).toFixed(1)}B`;
  return v >= 1e12 ? `${(v / 1e12).toFixed(2)} 万亿` : `${Math.round(v / 1e8).toLocaleString("zh-CN")} 亿`; // i18n-ignore
}

/** A signed flow of money: "+19.44 亿" / "−4,320 万", or "+1.94B" / "−43.2M". */
export function flow(v: number): string {
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const a = Math.abs(v);
  if (current === "en") return sign + (a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : `${Math.round(a / 1e3)}K`);
  return sign + (a >= 1e8 ? `${(a / 1e8).toFixed(2)} 亿` : `${Math.round(a / 1e4).toLocaleString("zh-CN")} 万`); // i18n-ignore
}

/** "11月28日 周五" style dates. */
export function dateText(d: Date, opts: Intl.DateTimeFormatOptions): string {
  return d.toLocaleDateString(numLocale(), opts);
}
