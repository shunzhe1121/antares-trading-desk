"use client";

/* Building blocks of the settings page. Every setting is a Row of the same shape (what it is, the control,
   an action), so groups of different sizes still read with one rhythm. A Guide is the one place where the
   interface explains how to do something: connecting an outside service, folded away until asked for. */
import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

export function Row({ id, title, note, children, action }: { id?: string; title: ReactNode; note?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-24 grid gap-x-8 gap-y-3 border-t border-line py-5 first:border-0 first:pt-0 md:grid-cols-[180px_minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0 md:pt-2">
        <p className="text-[15px] font-[600]">{title}</p>
        {note && <p className="mt-0.5 text-[12px] leading-5 text-ink-3">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
      {action && <div className="flex flex-wrap items-center gap-2 md:justify-self-end">{action}</div>}
    </div>
  );
}

/** Numbered steps for connecting an outside service, shown on request. */
export function Guide({ label, steps, link }: { label: string; steps: string[]; link?: { href: string; text: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex items-center gap-1 text-[12px] font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
          {label}
          <ChevronDown className={clsx("size-3.5 transition-transform", open && "rotate-180")} />
        </button>
        {link && (
          <a href={link.href} target="_blank" rel="noreferrer" className="text-[12px] text-ink-3 underline decoration-line-2 underline-offset-4 hover:text-ink">
            {link.text} ↗
          </a>
        )}
      </span>
      {open && (
        <ol className="mt-3 max-w-[64ch] list-decimal space-y-1.5 pl-5 text-[13px] leading-6 text-ink-2 marker:text-ink-3">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** A lit dot for "on", a hollow one for "off". */
export function Dot({ on }: { on: boolean }) {
  return <span className={clsx("inline-block size-2 shrink-0 rounded-full", on ? "bg-ink shadow-[0_0_8px_#F2F2EE]" : "border border-ink-3")} />;
}
