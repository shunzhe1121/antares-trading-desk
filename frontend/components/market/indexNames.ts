import { msg, t } from "@/lib/i18n";

/** The indices market/sources.INDICES returns, by code: a short name for the one-line band, the full name elsewhere. */
const NAMES: Record<string, { short: string; full: string }> = {
  "000001": { short: msg("上证"), full: msg("上证指数") },
  "399001": { short: msg("深成"), full: msg("深证成指") },
  "399006": { short: msg("创业板"), full: msg("创业板指") },
  "000688": { short: msg("科创50"), full: msg("科创50") },
  "000300": { short: msg("沪深300"), full: msg("沪深300") },
  "899050": { short: msg("北证50"), full: msg("北证50") },
};

export const indexName = (code: string, fallback: string, short = false) => {
  const n = NAMES[code];
  return n ? t(short ? n.short : n.full) : fallback;
};
