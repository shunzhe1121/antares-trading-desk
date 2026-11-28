"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, ChartSpline, House, Settings2, WalletCards } from "lucide-react";
import { DISPLAY } from "@/lib/lab";

const DIRECTIONS = [
  { href: "/lab/a", label: "A 透镜" },
  { href: "/lab/b", label: "B 星图" },
  { href: "/lab/c", label: "C 转盘" },
];


const TABS = [
  { icon: House, label: "今日" },
  { icon: WalletCards, label: "持仓" },
  { icon: ChartSpline, label: "复盘" },
  { icon: Bell, label: "提醒" },
  { icon: Settings2, label: "设置" },
];

/** Prototype shell: a direction switcher for comparing, and one floating dock shared by all three. */
export default function LabLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="min-h-svh bg-black text-[#FFF1DC]" style={{ fontFamily: DISPLAY }}>
      <nav aria-label="设计方向" className={`fixed right-3 top-[max(env(safe-area-inset-top),12px)] z-50 flex gap-1 rounded-full border border-white/10 bg-black/60 p-1 text-[12px] backdrop-blur-xl`}>
        {DIRECTIONS.map((d) => (
          <Link key={d.href} href={d.href} className={`rounded-full px-3 py-1.5 transition-colors ${path === d.href ? "bg-[#FFF1DC] text-black" : "text-[#FFF1DC]/70 hover:text-[#FFF1DC]"}`}>
            {d.label}
          </Link>
        ))}
      </nav>
      {children}
      <nav aria-label="主导航" className="fixed inset-x-0 bottom-[max(env(safe-area-inset-bottom),14px)] z-50 flex justify-center">
        <div className="flex items-center gap-1 rounded-[26px] border border-white/10 bg-[rgba(20,16,14,.55)] p-1.5 shadow-[0_20px_60px_-10px_rgba(0,0,0,.8)] backdrop-blur-2xl backdrop-saturate-150">
          {TABS.map(({ icon: Icon, label }, i) => (
            <button key={label} className={`group flex w-[58px] flex-col items-center gap-0.5 rounded-[20px] py-2 text-[10px] transition-colors ${i === 0 ? "bg-white/10 text-[#FFF1DC]" : "text-[#FFF1DC]/50 hover:text-[#FFF1DC]/90"}`}>
              <Icon className="size-[20px] transition-transform duration-200 group-active:scale-90" strokeWidth={i === 0 ? 2.2 : 1.7} />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
