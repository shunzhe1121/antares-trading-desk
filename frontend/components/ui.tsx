"use client";

/* Shared parts in the "Observatory" language: black, white light, hairline scales, wide numerals.
   States are shown by how much light something gives off, never by colour; colour is for money only. */
import clsx from "clsx";
import { Check, Info, Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";

/** Page frame: every desk page except the home desk sits in this column. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("mx-auto w-full max-w-[1240px] px-5 pb-28 pt-[max(env(safe-area-inset-top),20px)] md:px-10 md:pb-16 md:pt-10", className)}>{children}</div>;
}

/** Page head: the page name set large, and up to a few readouts on the right. */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-10 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
      <h1 className="text-[44px] font-[760] leading-none tracking-[-0.03em] md:text-[56px]" style={{ fontStretch: "112%" }}>
        {title}
      </h1>
      {children && <div className="flex flex-wrap items-end gap-x-10 gap-y-4">{children}</div>}
    </header>
  );
}

/** A small ⓘ that shows a definition on hover, focus or tap. For terms a reader may not know; the
 *  interface itself is never explained in prose. */
/** ⓘ that shows its text on hover or tap. `align="right"` opens the text leftwards, for an ⓘ in a right corner. */
export function Help({ children, className, align = "left" }: { children: ReactNode; className?: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={clsx("relative inline-flex align-middle", className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={t("说明")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="rounded-full p-0.5 text-ink-3 transition-colors hover:text-ink focus-visible:text-ink"
      >
        <Info className="size-[14px]" />
      </button>
      {open && (
        <span
          role="tooltip"
          className={clsx(
            "absolute top-full z-30 mt-2 w-max max-w-[300px] rounded-[10px] border border-line-2 bg-black/95 px-3 py-2 text-[12px] font-[400] leading-5 text-ink-2 shadow-[0_12px_40px_rgba(0,0,0,.6)]",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** A big instrument readout. `tone` is only for money: pass the signed amount to colour it red / green. */
export function Readout({ label, value, tone, sub, size = 34, className }: { label: ReactNode; value: ReactNode; tone?: number | null; sub?: ReactNode; size?: number; className?: string }) {
  const color = tone === undefined || tone === null || tone === 0 ? undefined : tone > 0 ? "var(--up)" : "var(--down)";
  return (
    <div className={clsx("min-w-0", className)}>
      <p className="text-[12px] text-ink-2">{label}</p>
      <p className="readout mt-2" style={{ fontSize: size, color }}>
        {value}
      </p>
      {sub && <p className="mt-1.5 text-[12px] tabular-nums text-ink-3">{sub}</p>}
    </div>
  );
}

/** A plate of the instrument: a hairline across the top, its name, then the content. With `side` the name
 *  sits in a left column on wide screens, like the legend beside a gauge. */
export function Plate({ label, help, aside, children, className, side = false }: { label: ReactNode; help?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; side?: boolean }) {
  return (
    <section className={clsx("border-t border-line pt-5", side && "lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10", className)}>
      <div className={clsx("mb-5 flex items-start justify-between gap-4", side && "lg:mb-0 lg:block")}>
        <h2 className="flex items-center gap-1.5 text-[15px] font-[650]">
          {label}
          {help && <Help>{help}</Help>}
        </h2>
        {aside && <div className={clsx("shrink-0", side && "lg:mt-4")}>{aside}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, valueClass }: { label: string; value: ReactNode; sub?: ReactNode; valueClass?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[12px] text-ink-2">{label}</span>
      <span className={clsx("readout text-[22px]", valueClass)}>{value}</span>
      {sub && <span className="text-[12px] tabular-nums text-ink-3">{sub}</span>}
    </div>
  );
}

/** Signed change as plain coloured figures (no filled badge). */
export function Pill({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const c = value === null || value === undefined || value === 0 ? "text-ink-2" : value > 0 ? "text-up" : "text-down";
  return <span className={clsx("num font-[650]", c, className)}>{children}</span>;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="inline-flex rounded-full border border-line-2 p-[3px] text-[13px]">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={clsx("whitespace-nowrap rounded-full px-3.5 py-1 font-[600] transition-colors duration-200", o.value === value ? "bg-ink text-black" : "text-ink-2 hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A switch that lights up: a dot in a hairline track; on = the dot moves across and glows. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={clsx("relative h-[24px] w-[44px] shrink-0 rounded-full border transition-colors duration-300", on ? "border-ink/60 bg-ink/10" : "border-line-2 bg-transparent")}
    >
      <span
        className={clsx("absolute top-1/2 size-[14px] -translate-y-1/2 rounded-full transition-all duration-300", on ? "left-[24px] bg-ink shadow-[0_0_12px_2px_rgba(242,242,238,.55)]" : "left-[4px] bg-ink-3")}
      />
    </button>
  );
}

/** Button with an in-place spinner and a clear "done" state. Primary is a white pill; secondary a hairline one. */
export function ActionButton({ onAction, children, variant = "filled", className }: {
  onAction: () => Promise<unknown>;
  children: ReactNode;
  variant?: "filled" | "tinted" | "plain" | "primary" | "ghost";
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [err, setErr] = useState("");
  const primary = variant === "filled" || variant === "primary";
  return (
    <span className={clsx("inline-flex flex-col items-start gap-1.5", className?.includes("w-full") && "w-full items-stretch")}>
      <button
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          setErr("");
          try {
            await onAction();
            setState("done");
            setTimeout(() => setState("idle"), 1600);
          } catch (e) {
            setErr((e as Error).message);
            setState("error");
          }
        }}
        className={clsx(
          "inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-5 text-[14px] font-[650] transition-all duration-200 active:scale-[0.97]",
          primary ? "bg-ink text-black hover:shadow-[0_0_24px_rgba(242,242,238,.35)]" : "border border-line-2 text-ink hover:border-ink/60",
          className,
        )}
      >
        {state === "busy" && <Loader2 className="size-4 animate-spin" />}
        {state === "done" && <Check className="size-4" strokeWidth={2.6} />}
        {state === "done" ? t("完成") : children}
      </button>
      {state === "error" && <span className="px-1 text-[12px] text-ink">{t("没有成功：{err}", { err })}</span>}
    </span>
  );
}

/** A row in a hairline list. */
export function Row({ children, className, onClick, ariaExpanded }: { children: ReactNode; className?: string; onClick?: () => void; ariaExpanded?: boolean }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      aria-expanded={ariaExpanded}
      className={clsx("flex w-full items-center gap-4 border-b border-line py-3.5 text-left last:border-0", onClick && "transition-colors hover:bg-surface", className)}
    >
      {children}
    </Tag>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] border border-dashed border-line-2 px-4 py-8 text-center text-[13px] text-ink-3">{children}</p>;
}

export function ErrorNote({ error }: { error: Error }) {
  return (
    <div className="mb-8 rounded-[14px] border border-line-2 p-4 text-[14px]">
      <p className="font-[650]">{t("读不到数据")}</p>
      <p className="mt-1 text-ink-2">{t("{msg}。确认后端在运行（docker compose up -d）后刷新。", { msg: error.message })}</p>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[12px] text-ink-2">
      {label}
      {children}
      {hint && <span className="text-[11px] text-ink-3">{hint}</span>}
    </label>
  );
}

/** Inputs are a value on a hairline, like a figure written on a scale. */
export const inputClass =
  "num w-full min-w-0 border-0 border-b border-line-2 bg-transparent px-0 py-2 text-[20px] font-[600] text-ink placeholder:text-ink-3 placeholder:font-[400] outline-none transition-colors focus:border-ink";

/** Text values (addresses, names, keys) on the same hairline, at reading size. */
export const textInputClass =
  "w-full min-w-0 border-0 border-b border-line-2 bg-transparent px-0 py-2 text-[14px] text-ink placeholder:text-ink-3 outline-none transition-colors focus:border-ink";

export const textareaClass =
  "w-full rounded-[12px] border border-line-2 bg-transparent px-3 py-2.5 text-[14px] leading-6 text-ink placeholder:text-ink-3 outline-none transition-colors focus:border-ink";
