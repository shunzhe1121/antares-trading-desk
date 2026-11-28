"use client";

/* The equity river as a timeline of golden light, in the spirit of a "sacred timeline": a year of
   cumulative P&L drawn as luminous strands that flow out of the far past and gather into today.
   Height above the river bed (the dotted white line) is the cumulative P&L, so the zero line is the bed.
   Three styles share one path and one strand shader:
     loom        strands braided around the path, loose in the past and pulled tight toward today
     confluence  hundreds of threads spread wide in the past that converge into the one path you took
     branches    a braided main line with a branch spinning off on every day you traded, sized by amount
   Gold means time and appears nowhere else in the app. */
import { OrbitControls, Stars } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { dateText, msg, numLocale, t } from "@/lib/i18n";

export type RiverPt = { day: string; cum_pnl: number; pnl?: number; buy?: number; sell?: number };
export type RiverStyle = "loom" | "confluence" | "branches";
export const RIVER_STYLES: { value: RiverStyle; label: string }[] = [
  { value: "loom", label: msg("编织") },
  { value: "confluence", label: msg("汇流") },
  { value: "branches", label: msg("分叉") },
];

const GOLD = new THREE.Color("#E9B65A");
const HOT = new THREE.Color("#FFF0C8");
const M = 1024; // samples along the river
const HEIGHT = 2.3; // world units for the largest |cum P&L|

/** Where day-fraction u (0 = first day shown, 1 = today) sits on the ground. */
function course(u: number): [number, number] {
  const x = -9.0 + 14.0 * u + 0.6 * Math.sin(u * Math.PI * 2);
  const z = -9.0 + 8.2 * u + 1.6 * Math.sin(u * Math.PI * 1.6);
  return [x, z];
}

type Path = {
  tex: THREE.DataTexture;
  curve: Float32Array;
  at: (i: number) => THREE.Vector3;
  tube: THREE.BufferGeometry;
  bed: THREE.BufferGeometry;
};

function buildPath(series: RiverPt[]): Path {
  const n = series.length;
  const raw = series.map((p) => p.cum_pnl);
  const maxAbs = Math.max(1, ...raw.map(Math.abs));
  // A 3-day centred mean keeps the course smooth; labels and the readout use the raw values.
  const smooth = raw.map((_, i) => {
    let s = 0;
    let k = 0;
    for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n) (s += raw[j]), k++;
    return s / k / maxAbs;
  });
  const lerpArr = (u: number) => {
    if (n === 1) return smooth[0];
    const x = u * (n - 1);
    const i = Math.min(n - 2, Math.max(0, Math.floor(x)));
    const f = x - i;
    return smooth[i] * (1 - f) + smooth[i + 1] * f;
  };
  const data = new Float32Array(M * 4);
  const curve = new Float32Array(M * 3);
  for (let s = 0; s < M; s++) {
    const u = s / (M - 1);
    const v = lerpArr(u);
    const [x, z] = course(u);
    data.set([x, v * HEIGHT, z, v], s * 4);
    curve.set([x, v * HEIGHT, z], s * 3);
  }
  const tex = new THREE.DataTexture(data, M, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;

  const at = (i: number) => {
    const s = Math.round((i / Math.max(1, n - 1)) * (M - 1));
    return new THREE.Vector3(curve[s * 3], curve[s * 3 + 1], curve[s * 3 + 2]);
  };
  const pts: THREE.Vector3[] = [];
  for (let s = 0; s < M; s += 8) pts.push(new THREE.Vector3(curve[s * 3], curve[s * 3 + 1], curve[s * 3 + 2]));
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 400, 0.42, 6, false);

  const B = 300;
  const bPos = new Float32Array(B * 3);
  const bU = new Float32Array(B);
  for (let k = 0; k < B; k++) {
    const u = k / (B - 1);
    const [x, z] = course(u);
    bPos.set([x, 0, z], k * 3);
    bU[k] = u;
  }
  const bed = new THREE.BufferGeometry();
  bed.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
  bed.setAttribute("aU", new THREE.BufferAttribute(bU, 1));
  return { tex, curve, at, tube, bed };
}

/* ------------------------------------------------------------------ strands */

type Strand = { u0: number; u1: number; seed: [number, number, number, number]; width: number; kind: 0 | 1; alpha: number; points: number };

function rnd(seed: number) {
  let s = seed % 2147483647;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function strandsFor(style: RiverStyle, series: RiverPt[]): Strand[] {
  const r = rnd(9173);
  const out: Strand[] = [];
  if (style === "loom") {
    for (let i = 0; i < 56; i++) {
      const tight = i < 10; // a few strands hug the path: the bright core of the braid
      out.push({
        u0: 0,
        u1: 1,
        seed: [r(), r(), tight ? 0.15 + r() * 0.25 : 0.35 + r() * 0.65, r()],
        width: tight ? 1.7 + r() * 1.0 : 0.9 + r() * 1.3,
        kind: 0,
        alpha: tight ? 0.42 : 0.3,
        points: 540,
      });
    }
  } else if (style === "confluence") {
    for (let i = 0; i < 300; i++) {
      const g = Math.sqrt(-2 * Math.log(r() || 1e-6)) * 0.55; // radial spread, mostly near the centre
      out.push({ u0: 0, u1: 1, seed: [r(), r(), Math.min(1.6, g), r()], width: 0.6 + r() * 0.9, kind: 0, alpha: 0.07 + r() * 0.1, points: 320 });
    }
  } else {
    for (let i = 0; i < 12; i++) out.push({ u0: 0, u1: 1, seed: [r(), r(), 0.2 + r() * 0.8, r()], width: 1.3 + r() * 1.1, kind: 0, alpha: 0.4, points: 540 });
    // One branch per side of every trading day; the bigger the amount, the longer and wider the branch.
    const n = series.length;
    const moves = series.flatMap((p, i) => [
      ...(p.buy ? [{ i, amt: p.buy, buy: true }] : []),
      ...(p.sell ? [{ i, amt: p.sell, buy: false }] : []),
    ]);
    const top = moves.sort((a, b) => b.amt - a.amt).slice(0, 140);
    const big = Math.max(1, ...top.map((m) => m.amt));
    for (const m of top) {
      const k = Math.sqrt(m.amt / big);
      const u0 = m.i / Math.max(1, n - 1);
      out.push({
        u0,
        u1: Math.min(1.08, u0 + 0.03 + 0.09 * k),
        // seed: angle, side (buy up / sell down), reach, unused
        seed: [r(), m.buy ? 1 : 0, 0.35 + 1.1 * k, r()],
        width: 0.8 + 1.4 * k,
        kind: 1,
        alpha: 0.35 + 0.45 * k,
        points: 60,
      });
    }
  }
  return out;
}

function strandGeometry(strands: Strand[]) {
  const total = strands.reduce((s, x) => s + x.points * 2, 0);
  const aS = new Float32Array(total);
  const aSide = new Float32Array(total);
  const aRange = new Float32Array(total * 2);
  const aSeed = new Float32Array(total * 4);
  const aW = new Float32Array(total);
  const aKind = new Float32Array(total);
  const aAlpha = new Float32Array(total);
  const idx: number[] = [];
  let v = 0;
  for (const st of strands) {
    for (let k = 0; k < st.points; k++) {
      const s = k / (st.points - 1);
      for (const side of [-1, 1]) {
        aS[v] = s;
        aSide[v] = side;
        aRange.set([st.u0, st.u1], v * 2);
        aSeed.set(st.seed, v * 4);
        aW[v] = st.width;
        aKind[v] = st.kind;
        aAlpha[v] = st.alpha;
        v++;
      }
      if (k < st.points - 1) {
        const a = v - 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  g.setAttribute("aS", new THREE.BufferAttribute(aS, 1));
  g.setAttribute("aSide", new THREE.BufferAttribute(aSide, 1));
  g.setAttribute("aRange", new THREE.BufferAttribute(aRange, 2));
  g.setAttribute("aSeed", new THREE.BufferAttribute(aSeed, 4));
  g.setAttribute("aW", new THREE.BufferAttribute(aW, 1));
  g.setAttribute("aKind", new THREE.BufferAttribute(aKind, 1));
  g.setAttribute("aAlpha", new THREE.BufferAttribute(aAlpha, 1));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);
  return g;
}

const strandVert = /* glsl */ `
  uniform sampler2D uPath;
  uniform float uTime, uReveal, uPR, uMode;
  uniform vec2 uRes;
  attribute float aS, aSide, aW, aKind, aAlpha;
  attribute vec2 aRange;
  attribute vec4 aSeed;
  varying float vSide, vAlpha, vSpark, vCore;

  vec4 pathAt(float t) {
    float x = clamp(t, 0.0, 1.0) * ${M - 1}.0;
    float i = floor(x);
    vec4 a = texture2D(uPath, vec2((i + 0.5) / ${M}.0, 0.5));
    vec4 b = texture2D(uPath, vec2((min(i + 1.0, ${M - 1}.0) + 0.5) / ${M}.0, 0.5));
    return mix(a, b, x - i);
  }

  vec2 offsetAt(float u, float s) {
    float a0 = aSeed.x * 6.2831;
    if (uMode < 0.5) {
      // loom: counter-rotating helices; loose in the past, pulled tight toward today
      float r = aSeed.z * mix(0.46, 0.13, smoothstep(0.0, 1.0, u));
      float dir = aSeed.y > 0.5 ? 1.0 : -1.0;
      float ang = a0 + dir * (u * 30.0 + uTime * 0.32);
      return r * vec2(cos(ang), sin(ang) * 0.75);
    } else if (uMode < 1.5) {
      // confluence: every thread starts far out and converges into the path
      float spread = pow(1.0 - u, 1.8) * 2.4 + 0.022;
      vec2 d = vec2(cos(a0), sin(a0) * 0.85) * aSeed.z;
      float wob = sin(u * 13.0 + aSeed.w * 6.2831 + uTime * 0.22) * 0.14 * (1.0 - u);
      return d * spread + vec2(wob, wob * 0.5);
    }
    if (aKind < 0.5) {
      float r = aSeed.z * 0.08;
      float dir = aSeed.y > 0.5 ? 1.0 : -1.0;
      float ang = a0 + dir * (u * 34.0 + uTime * 0.35);
      return r * vec2(cos(ang), sin(ang) * 0.75);
    }
    // branches: leave the main line on the trading day and curl away; buys rise, sells fall
    float side = aSeed.y > 0.5 ? 1.0 : -1.0;
    vec2 dir = normalize(vec2(cos(a0) * 0.9, side * (0.55 + 0.45 * abs(sin(a0)))));
    float sway = sin(uTime * 0.6 + a0 * 3.0) * 0.06 * s;
    return dir * pow(s, 1.5) * aSeed.z + vec2(sway, 0.0);
  }

  vec3 strandPos(float s) {
    float u = mix(aRange.x, aRange.y, s);
    vec4 P = pathAt(u);
    // Frame from the course on the ground, not the 3D tangent: steep days would otherwise twist the strands.
    vec3 T = pathAt(u + 0.003).xyz - pathAt(u - 0.003).xyz;
    vec3 H = normalize(vec3(T.x, 0.0, T.z));
    vec3 L = normalize(cross(H, vec3(0.0, 1.0, 0.0)));
    vec3 U = vec3(0.0, 1.0, 0.0);
    vec3 p = P.xyz;
    if (u > 1.0) p += H * (u - 1.0) * 9.0; // a branch may run a little past today
    vec2 o = offsetAt(min(u, 1.0), s);
    return p + L * o.x + U * o.y;
  }

  void main() {
    float u = mix(aRange.x, aRange.y, aS);
    float ds = 1.0 / 400.0;
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(strandPos(aS), 1.0);
    vec4 cp = projectionMatrix * modelViewMatrix * vec4(strandPos(max(aS - ds, 0.0)), 1.0);
    vec4 cn = projectionMatrix * modelViewMatrix * vec4(strandPos(min(aS + ds, 1.0)), 1.0);
    vec2 dir = (cn.xy / cn.w - cp.xy / cp.w) * uRes;
    dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);
    float depthScale = clamp(11.0 / c0.w, 0.55, 1.5);
    float halfPx = (aW * 1.6 + 1.2) * uPR * depthScale; // wide enough for the soft glow edge
    c0.xy += nrm * aSide * halfPx * 2.0 / uRes * c0.w;
    gl_Position = c0;

    float shown = step(min(u, 1.0), uReveal);
    float age = mix(0.16, 1.0, pow(clamp(u, 0.0, 1.0), 1.15)); // the past is mist
    float tail = aKind > 0.5 ? pow(1.0 - aS, 1.3) : 1.0;
    float spark = pow(fract(u * 8.0 - uTime * 0.11 * (0.7 + aSeed.w * 0.6) + aSeed.x), 22.0);
    float front = exp(-pow((uReveal - u) * 40.0, 2.0)) * step(uReveal, 0.999);
    vSide = aSide;
    vSpark = spark * shown;
    vCore = aW;
    vAlpha = shown * age * tail * aAlpha + front * 0.6;
  }
`;

const strandFrag = /* glsl */ `
  uniform vec3 uGold, uHot;
  varying float vSide, vAlpha, vSpark, vCore;
  void main() {
    float e = 1.0 - abs(vSide);
    float body = smoothstep(0.35, 1.0, e);      // the line itself
    float halo = e * e * 0.35; // soft light around it
    float a = (body * 0.9 + halo) * vAlpha * (1.0 + vSpark * 2.4);
    vec3 col = mix(uGold, uHot, clamp(body * 0.12 + vSpark, 0.0, 1.0));
    if (a < 0.003) discard;
    gl_FragColor = vec4(col * (1.0 + vSpark * 1.8), a);
  }
`;

const bedVert = /* glsl */ `
  uniform float uPR, uReveal;
  attribute float aU;
  varying float vAlpha;
  void main() {
    vAlpha = mix(0.10, 0.38, aU) * step(aU, uReveal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = 2.0 * uPR * 6.0 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
const bedFrag = /* glsl */ `
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = exp(-dot(c, c) * 18.0) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(0.95, 0.95, 0.93, a);
  }
`;

/* ------------------------------------------------------------------ scene */

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.16, "rgba(255,255,255,.6)");
  grd.addColorStop(0.45, "rgba(255,255,255,.12)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => setR(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  return r;
}

const MODE: Record<RiverStyle, number> = { loom: 0, confluence: 1, branches: 2 };

type Clock = { uTime: { value: number }; uReveal: { value: number } };

/** Glow materials are built here rather than as JSX props so they hold the shared clock uniforms by reference. */
function additive(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
}

function Strands({ path, style, series, clock }: { path: Path; style: RiverStyle; series: RiverPt[]; clock: Clock }) {
  const { gl, size } = useThree();
  const geo = useMemo(() => strandGeometry(strandsFor(style, series)), [style, series]);
  const mat = useMemo(
    () =>
      additive(strandVert, strandFrag, {
        ...clock,
        uPath: { value: path.tex },
        uPR: { value: Math.min(gl.getPixelRatio(), 2) },
        uRes: { value: new THREE.Vector2(1, 1) },
        uMode: { value: MODE[style] },
        uGold: { value: GOLD },
        uHot: { value: HOT },
      }),
    [path, gl, clock, style],
  );
  useEffect(() => {
    const pr = Math.min(gl.getPixelRatio(), 2);
    mat.uniforms.uRes.value.set(size.width * pr, size.height * pr);
  }, [mat, size, gl]);
  useEffect(() => () => (geo.dispose(), mat.dispose()), [geo, mat]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
}

type Mark = { key: string; at: THREE.Vector3; scale: number };

function Scene({ series, path, style, reduced, hover, onHover, marks, anchors }: {
  series: RiverPt[];
  path: Path;
  style: RiverStyle;
  reduced: boolean;
  hover: number | null;
  onHover: (i: number | null) => void;
  marks: Mark[];
  anchors: React.RefObject<Map<string, HTMLElement>>;
}) {
  const glow = useMemo(() => glowTexture(), []);
  const { camera, size } = useThree();
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const world = useRef<THREE.Group>(null);
  const clock: Clock = useMemo(() => ({ uTime: { value: 0 }, uReveal: { value: reduced ? 1 : 0 } }), [reduced]);
  const bedMat = useMemo(() => additive(bedVert, bedFrag, { uReveal: clock.uReveal, uPR: { value: 1.5 } }), [clock]);
  const now = useRef<THREE.Sprite>(null);
  const n = series.length;

  // Replay the reveal when the style changes, so the switch reads as a deliberate redraw.
  useEffect(() => {
    if (!reduced) clock.uReveal.value = 0;
  }, [style, clock, reduced]);

  useFrame((state, dt) => {
    const time = reduced ? 14 : state.clock.elapsedTime;
    clock.uTime.value = time;
    if (!reduced) clock.uReveal.value = Math.min(1, clock.uReveal.value + dt / 2.8);
    if (world.current && !reduced) world.current.rotation.y = Math.sin(time * 0.07) * 0.08;
    if (now.current) {
      const s = (clock.uReveal.value > 0.98 ? 1.25 : 0.01) * (1 + 0.1 * Math.sin(time * 2));
      now.current.scale.set(s, s, 1);
    }
    // Labels live in a plain DOM layer over the canvas; place each one where its point projects.
    const els = anchors.current;
    if (!els || !world.current) return;
    for (const m of marks) {
      const el = els.get(m.key);
      if (!el) continue;
      tmp.copy(m.at).applyMatrix4(world.current.matrixWorld);
      const dist = camera.position.distanceTo(tmp);
      tmp.project(camera);
      if (tmp.z > 1) {
        el.style.visibility = "hidden";
        continue;
      }
      const x = ((tmp.x + 1) / 2) * size.width;
      const y = ((1 - tmp.y) / 2) * size.height;
      const k = Math.min(1.3, Math.max(0.55, (m.scale * 9) / dist));
      el.style.visibility = "visible";
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${k.toFixed(3)})`;
    }
  });

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const p = world.current ? world.current.worldToLocal(e.point.clone()) : e.point;
    let best = 0;
    let bd = Infinity;
    for (let s = 0; s < M; s += 2) {
      const dx = path.curve[s * 3] - p.x;
      const dy = path.curve[s * 3 + 1] - p.y;
      const dz = path.curve[s * 3 + 2] - p.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd) (bd = d), (best = s);
    }
    onHover(Math.round((best / (M - 1)) * (n - 1)));
  };

  const hi = hover !== null && hover < n ? hover : n - 1;
  return (
    <>
      <Stars radius={60} depth={40} count={2600} factor={2.4} saturation={0} fade speed={reduced ? 0 : 0.4} />
      <group ref={world}>
        <points geometry={path.bed} material={bedMat} />
        <Strands path={path} style={style} series={series} clock={clock} />
        <sprite ref={now} position={path.at(n - 1)} scale={[0.01, 0.01, 1]}>
          <spriteMaterial map={glow} color="#FFF4DC" transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
        <mesh geometry={path.tube} onPointerMove={onMove} onPointerOut={() => onHover(null)}>
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>

        <sprite position={path.at(hi)} scale={[0.6, 0.6, 1]} visible={hover !== null}>
          <spriteMaterial map={glow} color="#FFF4DC" transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
      </group>
    </>
  );
}

const signedText = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v)).toLocaleString(numLocale())}`;
const moneyColor = (v: number) => (v > 0 ? "var(--up)" : v < 0 ? "var(--down)" : undefined);

function Tag({ title, day, value }: { title: string; day: string; value: number }) {
  return (
    <div className="pointer-events-none select-none whitespace-nowrap rounded-full border border-[#F2F2EE]/15 bg-black/50 px-3 py-1 text-[12px] leading-tight text-[#F2F2EE] backdrop-blur-md">
      <span className="text-[#F2F2EE]/55">{title}</span>{" "}
      <span className="font-[700] tabular-nums" style={{ color: moneyColor(value) }}>
        {signedText(value)}
      </span>
      <span className="ml-1.5 tabular-nums text-[#F2F2EE]/40">{day.slice(2).replaceAll("-", ".")}</span>
    </div>
  );
}

function DayCard({ pt, shown }: { pt: RiverPt; shown: boolean }) {
  const traded = (pt.buy ?? 0) + (pt.sell ?? 0) > 0;
  return (
    <div
      className="pointer-events-none select-none whitespace-nowrap rounded-[14px] border border-[#F2F2EE]/15 bg-black/65 px-3.5 py-2.5 text-[#F2F2EE] backdrop-blur-md transition-opacity duration-150"
      style={{ opacity: shown ? 1 : 0 }}
    >
      <p className="text-[11px] tabular-nums text-[#F2F2EE]/50">{pt.day}</p>
      <p className="mt-0.5 text-[16px] font-[750] tabular-nums" style={{ color: moneyColor(pt.cum_pnl) }}>
        {t("累计 {v}", { v: signedText(pt.cum_pnl) })}
      </p>
      {pt.pnl !== undefined && (
        <p className="text-[12px] tabular-nums text-[#F2F2EE]/60">
          {t("当天")} <span style={{ color: moneyColor(pt.pnl) }}>{signedText(pt.pnl)}</span>
        </p>
      )}
      {traded && (
        <p className="mt-1 border-t border-[#F2F2EE]/10 pt-1 text-[11px] tabular-nums text-[#F2F2EE]/55">
          {pt.buy ? t("买入 {v}", { v: Math.round(pt.buy).toLocaleString(numLocale()) }) : ""}
          {pt.buy && pt.sell ? "，" : ""}
          {pt.sell ? t("卖出 {v}", { v: Math.round(pt.sell).toLocaleString(numLocale()) }) : ""}
        </p>
      )}
    </div>
  );
}

export default function TimeRiver({ series, style }: { series: RiverPt[]; style: RiverStyle }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const anchors = useRef(new Map<string, HTMLElement>());
  const path = useMemo(() => buildPath(series), [series]);
  const n = series.length;
  const labels = useMemo(() => {
    if (!n) return [];
    const vals = series.map((p) => p.cum_pnl);
    const iMax = vals.indexOf(Math.max(...vals));
    const iMin = vals.indexOf(Math.min(...vals));
    return [
      { i: iMax, text: t("最高") },
      { i: iMin, text: t("最低") },
    ].filter((l, k, arr) => l.i !== n - 1 && arr.findIndex((x) => x.i === l.i) === k);
  }, [series, n]);

  const months = useMemo(() => {
    // Month names for a year or less; over longer spans each new year is named and only quarters get a month.
    const out: { i: number; text: string }[] = [];
    const long = series.length > 260;
    const gap = Math.max(14, Math.round(series.length / 16));
    let prev = "";
    series.forEach((p, i) => {
      const m = p.day.slice(0, 7);
      const month = Number(p.day.slice(5, 7));
      if (m !== prev && i > 0) {
        const newYear = month === 1 || p.day.slice(0, 4) !== prev.slice(0, 4);
        const text = newYear && long ? p.day.slice(0, 4) : dateText(new Date(2000, month - 1, 1), { month: "short" });
        const wanted = !long || newYear || month % 3 === 1;
        if (wanted && (!out.length || i - out[out.length - 1].i > gap)) out.push({ i, text });
      }
      prev = m;
    });
    return out;
  }, [series]);

  const hi = hover !== null && hover < n ? hover : n - 1;
  const marks = useMemo<Mark[]>(() => {
    const out: Mark[] = months.map((m) => {
      const p = path.at(m.i);
      return { key: `m${m.i}`, at: new THREE.Vector3(p.x, 0, p.z), scale: 1.1 };
    });
    for (const l of labels) {
      const p = path.at(l.i);
      out.push({ key: `t${l.text}`, at: new THREE.Vector3(p.x, p.y + (series[l.i].cum_pnl >= 0 ? 0.5 : -0.5), p.z), scale: 1.25 });
    }
    const p = path.at(hi);
    out.push({ key: "day", at: new THREE.Vector3(p.x, p.y + 0.55, p.z), scale: 1.25 });
    return out;
  }, [months, labels, path, hi, series]);
  const anchor = (key: string) => (el: HTMLElement | null) => {
    if (el) anchors.current.set(key, el);
    else anchors.current.delete(key);
  };
  const mid = useMemo(() => {
    const v = series.map((p) => p.cum_pnl);
    const maxAbs = Math.max(1, ...v.map(Math.abs));
    return ((Math.max(0, ...v) + Math.min(0, ...v)) / 2 / maxAbs) * HEIGHT;
  }, [series]);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={box} className="relative h-full w-full">
      <Canvas
        frameloop={visible ? "always" : "never"}
        // measure the layout size, not the on-screen box: the stage is scaled while it scrolls into view
        resize={{ offsetSize: true }}
        camera={{ position: [1.0, 2.9 + mid, 9.4], fov: 42, near: 0.1, far: 200 }}
        dpr={[1, 2]}
        gl={{ antialias: false, alpha: true, powerPreference: "high-performance" }}
        aria-label={t("盈亏长河：累计盈亏的金色时间线，可拖动旋转，指向线条查看某一天")}
      >
        <Scene series={series} path={path} style={style} reduced={reduced} hover={hover} onHover={setHover} marks={marks} anchors={anchors} />
        <OrbitControls target={[-0.6, mid, -3.6]} enablePan={false} minDistance={4.5} maxDistance={18} maxPolarAngle={Math.PI / 2.02} enableDamping dampingFactor={0.06} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur intensity={0.85} luminanceThreshold={0.22} luminanceSmoothing={0.3} radius={0.72} />
        </EffectComposer>
      </Canvas>
      {/* labels: plain DOM over the canvas, moved every frame by the scene (no per-label React roots) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {months.map((m) => (
          <span key={`m${m.i}`} ref={anchor(`m${m.i}`)} className="invisible absolute left-0 top-0 select-none whitespace-nowrap text-[11px] text-[#F2F2EE]/35">
            {m.text}
          </span>
        ))}
        {labels.map((l) => (
          <span key={`t${l.text}`} ref={anchor(`t${l.text}`)} className="invisible absolute left-0 top-0">
            <Tag title={l.text} day={series[l.i].day} value={series[l.i].cum_pnl} />
          </span>
        ))}
        <span ref={anchor("day")} className="invisible absolute left-0 top-0">
          <DayCard pt={series[hi]} shown={hover !== null} />
        </span>
      </div>
    </div>
  );
}
