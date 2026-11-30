"use client";

import { useEffect, useState } from "react";
import { ActionButton, textInputClass } from "@/components/ui";
import { send, useApi } from "@/lib/api";
import { t } from "@/lib/i18n";

/** A name the trade records carry without a code, with the closest names the server knows (services.missing_codes). */
export type MissingCode = {
  name: string;
  trades: number;
  candidates: { code: string; name: string; exact: boolean }[];
};

const OPEN_EVENT = "antares:missing-codes";
const SEEN_KEY = "antares.missingCodesSeen";

/** Open the dialog from anywhere: after an import, or from a holding marked "no code". */
export function openMissingCodes() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function seen(): string | null {
  try {
    return sessionStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function markSeen(names: string) {
  try {
    sessionStorage.setItem(SEEN_KEY, names);
  } catch {
    /* storage unavailable: the dialog may show again on the next load */
  }
}

/** Mounted once for the whole desk. Comes up by itself when names without a code exist that this browser
 *  session has not been asked about yet (imports also arrive in the background), and on request. */
export function MissingCodesDialog() {
  const { data, mutate } = useApi<MissingCode[]>("/api/codes/missing");
  const [open, setOpen] = useState(false);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const list = data ?? [];
  const names = list.map((m) => m.name).join("|");

  useEffect(() => {
    const show = () => mutate().then(() => setOpen(true));
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, [mutate]);

  useEffect(() => {
    if (names && seen() !== names) setOpen(true);
  }, [names]);

  // Prefill the one name that matches exactly once normalized; the rest are left to the user.
  useEffect(() => {
    setCodes((c) => {
      const next = { ...c };
      for (const m of list)
        if (next[m.name] === undefined && m.candidates[0]?.exact)
          next[m.name] = m.candidates[0].code;
      return next;
    });
  }, [names]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    markSeen(names);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // re-bound each render so close() sees the current names

  if (!open || !list.length) return null;
  const filled = list.filter((m) => /^\d{6}$/.test(codes[m.name] ?? ""));

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="missing-codes-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85svh] w-full max-w-[620px] flex-col rounded-[22px] border border-line-2 bg-[#0B0B0B] shadow-[0_30px_120px_-20px_rgba(242,242,238,.18)]"
      >
        <header className="px-7 pb-4 pt-6">
          <h2 id="missing-codes-title" className="text-[20px] font-[700]">
            {t("{n} 个名字没有代码", { n: list.length })}
          </h2>
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto px-7">
          {list.map((m) => (
            <li key={m.name} className="border-t border-line py-4">
              <div className="flex items-center justify-between gap-6">
                <span>
                  <span className="block text-[15px] font-[650]">{m.name}</span>
                  <span className="block text-[12px] text-ink-3">
                    {t("{n} 笔成交", { n: m.trades })}
                  </span>
                </span>
                <span className="block w-[150px] shrink-0">
                  <input
                    className={textInputClass + " tabular-nums"}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder={t("6 位代码")}
                    aria-label={t("{name} 的代码", { name: m.name })}
                    value={codes[m.name] ?? ""}
                    onChange={(e) =>
                      setCodes({
                        ...codes,
                        [m.name]: e.target.value.replace(/\D/g, ""),
                      })
                    }
                  />
                </span>
              </div>
              {m.candidates.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {m.candidates.map((c) => {
                    const on = codes[m.name] === c.code;
                    return (
                      <button
                        key={c.code}
                        onClick={() => setCodes({ ...codes, [m.name]: c.code })}
                        className={`rounded-full border px-3 py-1.5 text-[12px] tabular-nums transition-colors ${on ? "border-ink bg-ink text-black" : "border-line-2 text-ink-2 hover:border-ink hover:text-ink"}`}
                      >
                        {c.code} {c.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </li>
          ))}
        </ul>
        <footer className="flex items-center justify-end gap-3 border-t border-line px-7 py-4">
          <button
            onClick={close}
            className="px-3 text-[13px] text-ink-3 hover:text-ink"
          >
            {t("稍后")}
          </button>
          <ActionButton
            onAction={async () => {
              if (!filled.length) throw new Error(t("还没有填代码"));
              for (const m of filled)
                await send("/api/codes", "POST", {
                  name: m.name,
                  code: codes[m.name],
                });
              const left = await mutate();
              if (!left?.length) setOpen(false);
            }}
          >
            {filled.length ? t("保存 {n} 个", { n: filled.length }) : t("保存")}
          </ActionButton>
        </footer>
      </div>
    </div>
  );
}
