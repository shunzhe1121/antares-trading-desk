"use client";

import { useApi, type Risk } from "@/lib/api";
import { t } from "@/lib/i18n";

/** The drawdown tier the account is in, by the user's own rules (services.risk_payload). A reminder only:
 *  nothing in normal times or when the user has switched the cooling-off rule off; a reversed strip of
 *  light while cooling off or past the reduce-only line. */
export default function RiskBanner({ coolAt }: { coolAt?: number }) {
  const r = useApi<Risk>("/api/risk", 300_000).data;
  if (!r || !r.enabled || r.state === "normal") return null;
  const dd = `${(Math.abs(r.drawdown) * 100).toFixed(1)}%`;
  const cooling = r.state === "cooling";
  const rules = cooling
    ? [t("不入金"), t("不补仓"), t("单笔风险减半")]
    : [coolAt ? t("回撤收回到 {p}% 以内解除", { p: Math.round(coolAt * 100) }) : t("回撤收回到冷静线以内解除")];
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[#F2F2EE]/[.08] px-5 py-2 text-[13px] lg:px-6">
      <span className="bg-ink px-2 py-0.5 text-[12px] font-[750] text-black shadow-[0_0_18px_rgba(242,242,238,.45)]">
        {cooling ? t("冷静期") : t("只减不加")}
      </span>
      <span className="font-[650] tabular-nums">{t("距高点回撤 {p}", { p: dd })}</span>
      {cooling && <span className="tabular-nums text-ink-2">{t("还剩 {n} 个交易日", { n: r.days_left })}</span>}
      <span className="text-ink-3">{t("你的规则：{r}", { r: rules.join(" · ") })}</span>
    </div>
  );
}
