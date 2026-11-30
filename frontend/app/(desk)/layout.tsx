"use client";

import { useEffect } from "react";
import { BottomTabs } from "@/components/Nav";
import { MissingCodesDialog } from "@/components/desk/MissingCodes";
import { SideRail } from "@/components/desk/Shell";
import { useApi } from "@/lib/api";
import { restoreLang, useLang } from "@/lib/i18n";
import { applyColorConvention, type ColorConvention } from "@/lib/lab";

/** Desktop first: a left rail on wide screens, the tab bar on phones. Each page sets its own width.
 *  The whole desk is keyed on the language, so switching remounts it and every `t()` reads the new one. */
export default function DeskLayout({ children }: { children: React.ReactNode }) {
  const conv = useApi<{ color_convention?: ColorConvention }>("/api/settings").data?.color_convention;
  useEffect(() => {
    if (conv) applyColorConvention(conv);
  }, [conv]);
  const lang = useLang();
  useEffect(restoreLang, []);
  return (
    <div key={lang} className="md:grid md:grid-cols-[68px_minmax(0,1fr)]">
      <SideRail />
      <main className="min-w-0 pb-24 md:pb-0">{children}</main>
      <BottomTabs />
      <MissingCodesDialog />
    </div>
  );
}
