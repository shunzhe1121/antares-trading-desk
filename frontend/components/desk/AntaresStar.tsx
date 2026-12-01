"use client";

/* The desk's emblem: a galaxy of glowing particles with Antares at its heart, in three.js.
   What it shows is the account:
   - how far the arms reach and how bright they are: today's move;
   - the warmth of the core: gold on a gain, silver on a loss;
   - the hairline ring in the galaxy's plane: today's loss budget, the lit arc is what is left.
   It unfolds out of the core while the number counts up. Drag to turn it; the pointer pushes the stars
   aside as it passes; every pulse (StarStage sends one when the count ends and on each click) sends a
   shock wave out through the arms, and StarStage times the number's sheen to its arrival using coreAt and
   WAVE_SPEED. Particles are moved in the vertex shader, so the CPU does almost nothing per frame.

   Materials are built in useMemo around one uniforms object and passed with material={}: written as
   JSX, `uniforms` is copied into each material and per-frame updates never reach the shaders. */
import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { t } from "@/lib/i18n";

export type StarInput = { pnlPct: number; budgetLeft: number };

/** Where the core appears for a canvas of this width / height, in units of the canvas height from its
 *  centre (x to the right, y up): right of centre, further right on wide screens, leaving the left
 *  side to the figure. */
export const coreAt = (aspect: number) => ({ x: Math.min(0.55, Math.max(0.2, aspect * 0.5 - 0.75)), y: 0.02 });
/** How fast the shock wave spreads, in canvas heights per second. */
export const WAVE_SPEED = 0.55;

const CAM_Z = 7;
const FOV = 40;
const UNIT = 2 * CAM_Z * Math.tan(((FOV / 2) * Math.PI) / 180); // world units per canvas height at z = 0
const TILT = new THREE.Euler(0.95, 0, 0.28); // the galaxy seen at a slant

/* ---------------------------------------------------------------- GLSL */

const GALAXY_VS = /* glsl */ `
uniform float uTime; uniform float uPx; uniform float uReach; uniform float uUnfold; uniform float uEnergy;
uniform vec3 uMouse; uniform float uMouseOn; uniform float uWave; uniform float uWaveSpeed;
attribute float aRadius; attribute float aAngle; attribute vec3 aJitter; attribute float aSize; attribute vec3 aColor;
varying vec3 vColor; varying float vAlpha;
void main(){
  float r = aRadius * uReach * uUnfold;
  // the whole galaxy turns, the inner parts a little faster
  float ang = aAngle + uTime * (0.05 + 0.06 / (0.35 + aRadius));
  vec3 p = vec3(cos(ang) * r, 0.0, sin(ang) * r) + aJitter * (0.15 + r * 0.32) * uUnfold;
  vec2 dir = normalize(p.xz + 1e-4);
  // the pointer pushes stars aside
  vec2 dm = p.xz - uMouse.xz;
  float push = exp(-dot(dm, dm) / 0.18) * uMouseOn;
  p.xz += normalize(dm + 1e-4) * push * 0.45;
  // the shock wave: a ring running out through the arms, shoving and lighting what it passes
  float ring = uWave * uWaveSpeed;
  float band = exp(-pow((length(p.xz) - ring) / 0.22, 2.0)) * exp(-uWave * 0.7) * step(0.0, uWave);
  p.xz += dir * band * 0.3;
  p.y += band * 0.08 * sin(aAngle * 7.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vColor = aColor * (1.0 + band * 2.2 + push * 0.8);
  vAlpha = (0.55 + 0.6 * uEnergy) * smoothstep(0.0, 0.3, uUnfold);
  gl_PointSize = uPx * aSize * (1.0 + band * 0.8) * (6.0 / -mv.z);
}`;

const DOT_FS = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
  if (d > 0.25) discard;
  gl_FragColor = vec4(vColor * exp(-d * 18.0) * vAlpha, 1.0);
}`;

// soft glow of gas along the arms: big, faint sprites that merge into bands
const GAS_FS = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
  if (d > 0.25) discard;
  gl_FragColor = vec4(vColor * exp(-d * 16.0) * vAlpha * 0.06, 1.0);
}`;

// dust lanes: dark, normally blended sprites that dim the stars behind them
const DUST_FS = /* glsl */ `
varying vec3 vColor; varying float vAlpha;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
  if (d > 0.25) discard;
  gl_FragColor = vec4(vec3(0.018, 0.012, 0.01), exp(-d * 14.0) * 0.28 * min(1.0, vAlpha * 1.4));
}`;

const SKY_VS = /* glsl */ `
uniform float uTime; uniform float uPx; attribute float aSeed; varying vec3 vColor; varying float vAlpha;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vColor = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.9, 0.78), aSeed);
  vAlpha = 0.25 + 0.5 * (0.5 + 0.5 * sin(uTime * (0.6 + aSeed * 1.4) + aSeed * 50.0)) * aSeed;
  gl_PointSize = uPx * (0.5 + aSeed * 0.9);
}`;

// the core: a hot point with a halo and four diffraction spikes, flaring with each wave
const CORE_FS = /* glsl */ `
uniform vec3 uCoreColor; uniform float uWave; uniform float uEnergy; uniform float uUnfold;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = length(c);
  float flash = 1.0 + 2.0 * exp(-max(uWave, 0.0) * 3.0) * step(0.0, uWave);
  float core = exp(-d*d*700.0)*2.4 + exp(-d*d*90.0)*0.55 + exp(-d*d*14.0)*0.16;
  float spikes = (exp(-abs(c.x)*170.0) * exp(-abs(c.y)*5.0) + exp(-abs(c.y)*170.0) * exp(-abs(c.x)*5.0)) * 0.75;
  gl_FragColor = vec4(uCoreColor * (core + spikes) * (0.6 + 0.5*uEnergy) * flash * uUnfold, 1.0);
}`;
const CORE_VS = /* glsl */ `uniform float uPx; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPx * 56.0; }`;

/* ---------------------------------------------------------------- the scene */

const rand = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => setR(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  return r;
}

const INNER = new THREE.Color(1.0, 0.8, 0.52);
const OUTER = new THREE.Color(0.42, 0.56, 0.92);
const KNOT = new THREE.Color(0.95, 0.5, 0.66); // star-forming knots along the arms
const DUST = new THREE.Color(0.1, 0.08, 0.07);

type Layer = "stars" | "gas" | "dust";

function galaxy(n: number, layer: Layer, seed: number) {
  const r = rand(seed);
  const arms = 4;
  const radius = new Float32Array(n);
  const angle = new Float32Array(n);
  const jitter = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const color = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    // the arms start outside a round bulge, so the centre is one smooth glow and not a cross
    const bulge = layer === "stars" && r() < 0.2;
    const rr = bulge ? Math.pow(r(), 1.8) * 0.2 : layer === "stars" ? 0.12 + Math.pow(r(), 1.35) * 0.88 : (layer === "dust" ? 0.3 : 0.24) + Math.pow(r(), 1.1) * (layer === "dust" ? 0.7 : 0.76);
    const arm = (i % arms) / arms;
    radius[i] = rr;
    // dust sits on the inner (trailing) edge of each arm
    const lag = layer === "dust" ? -0.22 : 0;
    angle[i] = arm * Math.PI * 2 + rr * 5.2 + lag + (r() - 0.5) * (bulge ? 6.3 : layer === "stars" ? 0.35 : 0.25);
    const spread = layer === "stars" ? 1 : 0.6;
    const s = () => Math.pow(r(), 3) * (r() < 0.5 ? 1 : -1) * spread;
    jitter.set(bulge ? [(r() - 0.5) * 0.5, (r() - 0.5) * 0.3, (r() - 0.5) * 0.5] : [s(), s() * 0.25, s()], i * 3);
    c.copy(INNER).lerp(OUTER, Math.min(1, rr * 1.25));
    const pick = r();
    if (layer === "stars") {
      if (!bulge && pick < 0.02 && rr > 0.25) c.copy(KNOT);
      // most stars faint, a few bright: what makes it read as stars and not sand
      c.multiplyScalar((pick > 0.97 ? 1.2 : 0.22 + Math.pow(r(), 2) * 0.55) * (bulge ? 0.55 : 1));
      size[i] = pick > 0.97 ? 1.9 : 0.45 + r() * 0.7;
    } else if (layer === "gas") {
      if (pick < 0.12 && rr > 0.3) c.copy(KNOT);
      size[i] = 5 + r() * 8;
    } else {
      c.copy(DUST);
      size[i] = 4 + r() * 6;
    }
    color.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("aRadius", new THREE.BufferAttribute(radius, 1));
  g.setAttribute("aAngle", new THREE.BufferAttribute(angle, 1));
  g.setAttribute("aJitter", new THREE.BufferAttribute(jitter, 3));
  g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  g.setAttribute("aColor", new THREE.BufferAttribute(color, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50); // positions are made in the shader
  return g;
}

function Scene({ input, pulse, reduced, small, pointerIn }: { input: StarInput; pulse: number; reduced: boolean; small: boolean; pointerIn: React.RefObject<boolean> }) {
  const { size } = useThree();
  const at = coreAt(size.width / Math.max(1, size.height));
  const center = useMemo(() => new THREE.Vector3(at.x * UNIT, at.y * UNIT, 0), [at.x, at.y]);
  const px = Math.max(1.2, size.height * 0.0042);
  const energy = Math.pow(Math.min(1, Math.abs(input.pnlPct) / 0.06), 0.6);

  const u = useMemo(
    () => ({
      uTime: { value: 0 },
      uPx: { value: px },
      uReach: { value: 2.0 },
      uUnfold: { value: 0 },
      uEnergy: { value: 0 },
      uMouse: { value: new THREE.Vector3(99, 0, 99) },
      uMouseOn: { value: 0 },
      uWave: { value: -1 },
      uWaveSpeed: { value: WAVE_SPEED * UNIT },
      uCoreColor: { value: new THREE.Color() },
    }),
    // one set shared by every material; values are updated below and each frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const mats = useMemo(() => {
    const add = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    return {
      galaxy: new THREE.ShaderMaterial({ uniforms: u, vertexShader: GALAXY_VS, fragmentShader: DOT_FS, ...add }),
      gas: new THREE.ShaderMaterial({ uniforms: u, vertexShader: GALAXY_VS, fragmentShader: GAS_FS, ...add }),
      dust: new THREE.ShaderMaterial({ uniforms: u, vertexShader: GALAXY_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, depthTest: false }),
      sky: new THREE.ShaderMaterial({ uniforms: u, vertexShader: SKY_VS, fragmentShader: DOT_FS, ...add }),
      core: new THREE.ShaderMaterial({ uniforms: u, vertexShader: CORE_VS, fragmentShader: CORE_FS, ...add }),
    };
  }, [u]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  useEffect(() => {
    u.uPx.value = px;
    // gold on a gain, silver on a loss
    u.uCoreColor.value.set(input.pnlPct >= 0 ? "#ffd9a3" : "#dfe7f5");
  }, [u, px, input.pnlPct]);

  const stars = useMemo(() => galaxy(small ? 20000 : 50000, "stars", 7), [small]);
  const gas = useMemo(() => galaxy(small ? 3000 : 7000, "gas", 11), [small]);
  const dust = useMemo(() => galaxy(small ? 2500 : 6000, "dust", 13), [small]);
  const sky = useMemo(() => {
    const n = small ? 600 : 1500;
    const r = rand(3);
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos.set([(r() - 0.5) * 40, (r() - 0.5) * 24, -8 - r() * 10], i * 3);
      seed[i] = Math.pow(r(), 1.6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    return g;
  }, [small]);
  const corePoint = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
    return g;
  }, []);

  const energyRef = useRef(energy);
  useEffect(() => {
    energyRef.current = energy;
  }, [energy]);
  const waveAt = useRef<number | null>(null);
  const clock = useRef(0);
  useEffect(() => {
    if (pulse) waveAt.current = clock.current;
  }, [pulse]);

  const group = useRef<THREE.Group>(null);
  const ringGroup = useRef<THREE.Group>(null);
  const plane = useMemo(() => new THREE.Plane(), []);
  const hit = useMemo(() => new THREE.Vector3(), []);
  const born = useRef<number | null>(null);
  useFrame((state) => {
    const time = reduced ? 20 : state.clock.elapsedTime;
    clock.current = time;
    if (born.current === null) born.current = time;
    // unfold out of the core while the number counts up
    const unfold = reduced ? 1 : 1 - Math.pow(1 - Math.min(1, (time - born.current) / 2.2), 3);
    const e = energyRef.current;
    u.uTime.value = time;
    u.uUnfold.value = unfold;
    u.uEnergy.value = e;
    u.uReach.value = 2.0 + 0.5 * e; // a quiet day still fills the stage; a big day spreads further
    if (ringGroup.current) ringGroup.current.scale.setScalar(u.uReach.value * 1.22 * unfold + 0.001);
    u.uWave.value = waveAt.current === null || reduced ? -1 : time - waveAt.current;
    // where the pointer meets the galaxy's plane, in the galaxy's own frame
    const g = group.current;
    if (g && pointerIn.current && !reduced) {
      const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
      plane.setFromNormalAndCoplanarPoint(normal, g.getWorldPosition(new THREE.Vector3()));
      state.raycaster.setFromCamera(state.pointer, state.camera);
      if (state.raycaster.ray.intersectPlane(plane, hit)) {
        u.uMouse.value.copy(g.worldToLocal(hit.clone()));
        u.uMouseOn.value += (1 - u.uMouseOn.value) * 0.12;
      }
    } else u.uMouseOn.value *= 0.9;
  });

  const budget = useMemo(() => {
    const R = 1; // scaled each frame to sit just outside the arms
    const pts = (from: number, to: number) =>
      Array.from({ length: 161 }, (_, i) => {
        const a = (from + (to - from) * (i / 160)) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R);
      });
    return { all: pts(0, 1), left: input.budgetLeft > 0.002 ? pts(1 - input.budgetLeft, 1) : null };
  }, [input.budgetLeft]);

  return (
    <>
      <points geometry={sky} material={mats.sky} />
      <group ref={group} position={center} rotation={TILT}>
        <points geometry={gas} material={mats.gas} renderOrder={1} />
        <points geometry={stars} material={mats.galaxy} renderOrder={2} />
        <points geometry={dust} material={mats.dust} renderOrder={3} />
        <points geometry={corePoint} material={mats.core} renderOrder={4} />
        <group ref={ringGroup}>
          <Line points={budget.all} color="#F2F2EE" lineWidth={1} transparent opacity={0.05} />
          {budget.left && <Line points={budget.left} color="#F2F2EE" lineWidth={1.1} transparent opacity={0.22} />}
        </group>
      </group>
    </>
  );
}

/** pulse: bump it to send a shock wave out from the core. */
export default function AntaresStar({ input, pulse }: { input: StarInput; pulse: number }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const pointerIn = useRef(false);
  const [visible, setVisible] = useState(true);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    setSmall(window.innerWidth < 768);
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={box} className="absolute inset-0" onPointerEnter={() => (pointerIn.current = true)} onPointerLeave={() => (pointerIn.current = false)}>
      <Canvas
        frameloop={visible ? "always" : "never"}
        camera={{ position: [0, 0, CAM_Z], fov: FOV, near: 0.1, far: 100 }}
        dpr={[1, 1.5]}
        gl={{ antialias: false, alpha: true, powerPreference: "high-performance" }}
        aria-label={t("心宿二星系：几万颗星组成的旋涡星系，心宿二在中心。旋臂伸展的范围和亮度是今天的涨跌幅，核心赚钱时金色、亏钱时银白，星系平面上的细环亮着的弧是今天还剩的亏损额度。可拖动，鼠标经过会拨开星星，点一下核心放出冲击波。")}
      >
        <Scene input={input} pulse={pulse} reduced={reduced} small={small} pointerIn={pointerIn} />
        <OrbitControls
          enablePan={false}
          enableZoom={false}
          enableDamping
          dampingFactor={0.06}
          rotateSpeed={0.5}
          minPolarAngle={Math.PI * 0.32}
          maxPolarAngle={Math.PI * 0.68}
          minAzimuthAngle={-0.6}
          maxAzimuthAngle={0.6}
        />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.35} luminanceSmoothing={0.4} radius={0.7} />
          <Vignette eskil={false} offset={0.3} darkness={0.65} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
