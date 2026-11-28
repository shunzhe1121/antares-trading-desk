"use client";

/* Dev preview of the review page's equity river, fed with synthetic data (no backend needed). */
import dynamic from "next/dynamic";
import { useMemo } from "react";

const TimeRiver = dynamic(() => import("@/components/TimeRiver"), { ssr: false });

export default function RiverLab() {
  const series = useMemo(() => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = [];
    let cum = 0;
    const d = new Date("2025-11-27");
    for (let i = 0; i < 250; i++) {
      d.setDate(d.getDate() + (d.getDay() === 5 ? 3 : 1));
      const vol = i > 120 && i < 160 ? 9000 : 3500;
      const pnl = (rnd() - 0.47) * vol + (i > 180 ? 900 : i > 60 && i < 110 ? -700 : 150);
      cum += pnl;
      const traded = rnd() < 0.35;
      out.push({ day: d.toISOString().slice(0, 10), pnl, cum_pnl: cum, buy: traded && rnd() < 0.6 ? Math.round(rnd() ** 2 * 120000) : 0, sell: traded && rnd() < 0.5 ? Math.round(rnd() ** 2 * 100000) : 0 });
    }
    return out;
  }, []);
  return (
    <div className="h-[640px] pt-14">
      <TimeRiver series={series} style="confluence" />
    </div>
  );
}
