"use client";

import { useEffect, useRef } from "react";

/** A quiet field of twinkling background stars. Pauses off-screen and under reduced motion. */
export default function Starfield({ count = 220, className = "" }: { count?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext("2d")!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stars = Array.from({ length: count }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() ** 3 * 1.4 + 0.3,
      p: Math.random() * Math.PI * 2,
      s: 0.4 + Math.random() * 1.2,
      warm: Math.random() < 0.25,
    }));
    let raf = 0;
    let visible = true;
    const fit = () => {
      const dpr = Math.min(devicePixelRatio, 2);
      cv.width = cv.clientWidth * dpr;
      cv.height = cv.clientHeight * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (t: number) => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      g.clearRect(0, 0, w, h);
      for (const s of stars) {
        const a = reduced ? 0.6 : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.001 * s.s + s.p));
        g.fillStyle = s.warm ? `rgba(220,226,255,${a * 0.9})` : `rgba(242,242,238,${a * 0.8})`;
        g.beginPath();
        g.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
        g.fill();
      }
      if (!reduced && visible) raf = requestAnimationFrame(draw);
    };
    fit();
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !reduced) raf = requestAnimationFrame(draw);
    });
    io.observe(cv);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [count]);
  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />;
}
