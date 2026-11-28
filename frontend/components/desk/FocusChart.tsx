"use client";

import { AreaSeries, createChart, createSeriesMarkers, CrosshairMode, LineStyle, type IChartApi, type SeriesMarker, type Time } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { C } from "@/lib/lab";
import type { StockFocus } from "./data";
import { t } from "@/lib/i18n";

/** Price of the holding in focus, with the user's own buys and sells and the average-cost line. */
export default function FocusChart({ data, days = 120 }: { data: StockFocus; days?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const chart = createChart(el.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: "rgba(242,242,238,.45)", fontFamily: '"Mona Sans Variable", system-ui', fontSize: 11, attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(242,242,238,.06)" } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: "rgba(242,242,238,.25)", labelBackgroundColor: "#1a1a1a", style: LineStyle.Solid, width: 1 },
        horzLine: { color: "rgba(242,242,238,.25)", labelBackgroundColor: "#1a1a1a" },
      },
      handleScale: { axisPressedMouseMove: false },
    });
    chartRef.current = chart;
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const closes = data.closes.slice(-days);
    const series = chart.addSeries(AreaSeries, {
      lineColor: C.core,
      lineWidth: 2,
      topColor: "rgba(242,242,238,.14)",
      bottomColor: "rgba(242,242,238,0)",
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerBackgroundColor: C.core,
      crosshairMarkerBorderColor: "#000",
    });
    series.setData(closes.map((c) => ({ time: c.date as Time, value: c.close })));
    if (data.avg_cost) {
      series.createPriceLine({ price: data.avg_cost, color: "rgba(242,242,238,.55)", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: t("成本") });
    }
    // One marker per day and side, snapped to the next trading day that has a close.
    const dates = closes.map((c) => c.date);
    const byDay = new Map<string, { side: "buy" | "sell"; qty: number }>();
    for (const f of data.fills) {
      const d = dates.find((x) => x >= f.date);
      if (!d) continue;
      const k = `${d}|${f.side}`;
      const cur = byDay.get(k);
      byDay.set(k, { side: f.side, qty: (cur?.qty ?? 0) + f.qty });
    }
    const markers: SeriesMarker<Time>[] = [...byDay.entries()]
      .map(([k, v]) => ({
        time: k.split("|")[0] as Time,
        position: v.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
        color: v.side === "buy" ? C.core : "rgba(242,242,238,.55)",
        shape: v.side === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
        size: 0.6,
      }))
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));
    const plugin = createSeriesMarkers(series, markers);
    chart.timeScale().fitContent();
    // Hovering a day lists what the user did that day.
    const onMove = (param: { time?: Time }) => {
      if (!param.time) return setHover(null);
      const day = String(param.time);
      const close = closes.find((c) => c.date === day)?.close;
      const prev = dates[dates.indexOf(day) - 1] ?? "";
      const own = data.fills.filter((f) => f.date > prev && f.date <= day);
      const buy = own.filter((f) => f.side === "buy");
      const sell = own.filter((f) => f.side === "sell");
      const avg = (xs: typeof own) => xs.reduce((a, f) => a + f.price * f.qty, 0) / xs.reduce((a, f) => a + f.qty, 0);
      const qty = (xs: typeof own) => xs.reduce((a, f) => a + f.qty, 0);
      const parts = [t("{m}月{d}日 收盘 {v}", { m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)), v: close?.toFixed(2) ?? "—" })];
      if (buy.length) parts.push(t("买入 {n} 股，均价 {v}", { n: qty(buy), v: avg(buy).toFixed(2) }));
      if (sell.length) parts.push(t("卖出 {n} 股，均价 {v}", { n: qty(sell), v: avg(sell).toFixed(2) }));
      setHover(parts.join(t("；")));
    };
    chart.subscribeCrosshairMove(onMove);
    return () => {
      // On unmount the chart itself is removed first (the effect above); then there is nothing to detach.
      if (chartRef.current !== chart) return;
      chart.unsubscribeCrosshairMove(onMove);
      plugin.detach();
      chart.removeSeries(series);
    };
  }, [data, days]);

  return (
    <div className="relative h-full w-full">
      <div ref={el} className="h-full w-full" />
      {hover && <p className="pointer-events-none absolute right-16 top-0 rounded-full bg-[#1a120e]/90 px-3 py-1 text-[12px] tabular-nums text-[#F2F2EE]/85">{hover}</p>}
    </div>
  );
}
