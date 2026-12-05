import { bigUnit, flow as flowText, numLocale, turnover } from "./i18n";

/** Today on the Shanghai trading calendar (YYYY-MM-DD), in whatever time zone the browser is; the server keeps Beijing time too (backend app/clock.py). */
export const todayCn = (addDays = 0) => new Date(Date.now() + 8 * 3600_000 + addDays * 864e5).toISOString().slice(0, 10);

export const money = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined || Number.isNaN(v)
    ? "—"
    : v.toLocaleString(numLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const signed = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${money(v, digits)}`;

export const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;

export const plainPct = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(digits)}%`;

/** A-share convention: red for gains, green for losses. */
export const tone = (v: number | null | undefined) =>
  v === null || v === undefined || v === 0 ? "text-ink-2" : v > 0 ? "text-up" : "text-down";

/** Big amounts in the current language's units (万 / K, M). */
export const wan = (v: number | null | undefined) => (v === null || v === undefined ? "—" : bigUnit(v));

/** A signed flow of money (main-force net inflow). */
export const flow = (v: number | null | undefined) => (v === null || v === undefined ? "—" : flowText(v));

/** Market turnover. */
export const yi = (v: number | null | undefined) => (v === null || v === undefined ? "—" : turnover(v));
