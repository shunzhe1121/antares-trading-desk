"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PAGES, isCurrent } from "@/components/desk/pages";
import { t } from "@/lib/i18n";

export function BottomTabs() {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-black/80 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${PAGES.length}, minmax(0, 1fr))` }}>
        {PAGES.map((p) => {
          const active = isCurrent(path, p.href);
          return (
            <li key={p.href}>
              <Link href={p.href} className={clsx("flex flex-col items-center gap-[3px] pb-1 pt-2 text-[10px] font-medium", active ? "lit text-ink" : "text-ink-3")}>
                <p.icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.8} />
                {t(p.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
