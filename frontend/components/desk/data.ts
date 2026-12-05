"use client";

import { useEffect, useMemo, useState } from "react";
import { bigUnit, numLocale } from "@/lib/i18n";
import { useApi, type Dashboard, type Margin, type Position } from "@/lib/api";

export type Fill = { date: string; side: "buy" | "sell"; price: number; qty: number };
export type StockFocus = { code: string; name: string; avg_cost: number | null; qty: number; closes: { date: string; close: number }[]; fills: Fill[] };
export type AlertEvent = { at: string; message: string; pushed: boolean };

/** User-set limits, saved on the settings page. These defaults show until the API answers. */
export type Limits = {
  daily_loss_pct: number;
  daily_loss_enabled: boolean;
  margin_warn: number;
  margin_call: number;
  margin_rate?: number;
  // the user's own risk rules (services.SETTING_DEFAULTS); cap_single is also the single-stock push line
  risk_per_trade?: number;
  dd_cool?: number;
  cool_days?: number;
  dd_stop?: number;
  cap_single?: number;
  cap_single_weak?: number;
  cap_total_weak?: number;
  crowd_board_gain?: number;
  crowd_margin_pct?: number;
};
export const DEFAULT_LIMITS: Limits = { daily_loss_pct: 0.02, daily_loss_enabled: true, margin_warn: 1.5, margin_call: 1.3 };

export function useDesk() {
  // While the backend is still downloading closes, poll faster so prices fill in on their own.
  const [warming, setWarming] = useState(false);
  const every = warming ? 8_000 : 60_000;
  const dash = useApi<Dashboard>("/api/dashboard", every);
  const pos = useApi<{ positions: Position[]; margin: Margin; total_mv: number }>("/api/positions", every);
  useEffect(() => setWarming(Boolean(dash.data?.prices?.running)), [dash.data?.prices?.running]);
  const alerts = useApi<AlertEvent[]>("/api/alerts", 60_000);
  const limits = useApi<Limits>("/api/settings");
  const positions = useMemo(() => pos.data?.positions ?? [], [pos.data]);

  // The holding in focus: the user's pick, else the biggest one that has a real code.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    try {
      setPicked(localStorage.getItem("antares.focus"));
    } catch {}
  }, []);
  const focusCode = useMemo(() => {
    if (picked && positions.some((p) => p.code === picked)) return picked;
    return positions.find((p) => !p.code.startsWith("N:"))?.code ?? null;
  }, [picked, positions]);
  const pick = (code: string) => {
    setPicked(code);
    try {
      localStorage.setItem("antares.focus", code);
    } catch {}
  };
  const focus = useApi<StockFocus>(focusCode && !focusCode.startsWith("N:") ? `/api/stock/${focusCode}?days=180` : null);

  return {
    dash: dash.data,
    positions,
    margin: pos.data?.margin ?? dash.data?.margin,
    totalMv: pos.data?.total_mv ?? dash.data?.total_mv ?? 0,
    alerts: alerts.data ?? [],
    limits: limits.data ?? DEFAULT_LIMITS,
    focusCode,
    focus: focus.data,
    pick,
    error: dash.error ?? pos.error,
    warming,
  };
}

/** How far the whole book can fall before maintenance ratio hits a threshold. */
export function dropToRatio(m: Margin | undefined, mv: number, threshold: number): number | null {
  if (!m || !m.liability || !mv) return null;
  const x = (m.total_asset - threshold * m.liability) / mv;
  return Math.max(0, x);
}

export const yuan = (v: number) => Math.round(v).toLocaleString(numLocale());
export const signedYuan = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${yuan(Math.abs(v))}`;
export const pctText = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(d)}%`);
export const wanText = (v: number) => bigUnit(v, "");
