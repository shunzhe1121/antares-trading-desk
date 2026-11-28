"use client";

import { useEffect, useState } from "react";
import { useApi, type Dashboard, type Position } from "@/lib/api";
import { dateText } from "@/lib/i18n";

/** Monochrome: white light on black. Colour means money (red gain / green loss) or, on the review river, time (gold). */
export const C = {
  space: "#000000",
  core: "#F2F2EE", // white light: text, marks, the star
  up: "var(--up)", // gains — P&L only; red or green depending on the user's colour convention
  down: "var(--down)", // losses — P&L only
  gold: "#F0C46C", // time — the equity river only
  dust: "#8A8A86", // secondary text
  // legacy names kept for the /lab prototypes
  fire: "#FF6347",
  companion: "#2BD67B",
  ember: "#F2F2EE",
} as const;

export const DISPLAY = '"Mona Sans Variable", "Noto Sans SC Variable", system-ui, sans-serif';

export const toneColor = (v: number | null | undefined) => (!v ? C.dust : v > 0 ? C.up : C.down);

/** The actual colour behind --up / --down, for canvas drawing where CSS variables don't apply. */
export function moneyHex(v: number) {
  if (typeof window === "undefined") return v >= 0 ? "#FF6347" : "#2BD67B";
  return getComputedStyle(document.documentElement).getPropertyValue(v >= 0 ? "--up" : "--down").trim() || (v >= 0 ? "#FF6347" : "#2BD67B");
}

export type ColorConvention = "cn" | "intl";

/** Apply the gain/loss colour convention to the page and remember it, so the next load paints right away. */
export function applyColorConvention(c: ColorConvention) {
  if (typeof document === "undefined") return;
  if (c === "intl") document.documentElement.dataset.colors = "intl";
  else delete document.documentElement.dataset.colors;
  try {
    localStorage.setItem("antares.colors", c);
  } catch {}
}

export type Desk = { dash?: Dashboard; positions?: Position[]; error?: Error };

export function useDesk(): Desk {
  const dash = useApi<Dashboard>("/api/dashboard", 60_000);
  const pos = useApi<{ positions: Position[] }>("/api/positions", 60_000);
  return { dash: dash.data, positions: pos.data?.positions, error: dash.error ?? pos.error };
}

/** Canvas-drawn effects need the web font loaded before their first draw. */
export function useFontsReady(specs: string[]) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all(specs.map((s) => document.fonts.load(s)))
      .catch(() => undefined)
      .then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready;
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(q.matches);
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

export const weekday = (iso?: string) => {
  const d = iso ? new Date(iso + "T00:00:00") : new Date();
  return dateText(d, { month: "long", day: "numeric", weekday: "long" });
};
