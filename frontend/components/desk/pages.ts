import { Activity, Bell, ChartSpline, House, Radar, ScrollText, Settings2, WalletCards, type LucideIcon } from "lucide-react";
import { msg } from "@/lib/i18n";

/** The desk's pages, in order. Labels are translation keys: render them with `t()`. The side rail (wide screens) and the bottom tabs (phones) both read this list. */
export const PAGES: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: msg("今日"), icon: House },
  { href: "/market", label: msg("市场"), icon: Activity },
  { href: "/intel", label: msg("情报"), icon: Radar },
  { href: "/positions", label: msg("持仓"), icon: WalletCards },
  { href: "/review", label: msg("复盘"), icon: ChartSpline },
  { href: "/archive", label: msg("档案"), icon: ScrollText },
  { href: "/alerts", label: msg("提醒"), icon: Bell },
  { href: "/settings", label: msg("设置"), icon: Settings2 },
];

/** A page is current when the path is it or sits under it ("/" only matches itself). */
export const isCurrent = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
