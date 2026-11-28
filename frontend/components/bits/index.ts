import dynamic from "next/dynamic";
import type { ComponentType } from "react";

// The React Bits components are untyped JSX; load them client-side only and accept any props.
type Loose = ComponentType<Record<string, unknown>>;
const load = (p: Promise<{ default: unknown }>) => p.then((m) => m.default as Loose);

export const ParticleText = dynamic(() => load(import("./ParticleText")), { ssr: false });
