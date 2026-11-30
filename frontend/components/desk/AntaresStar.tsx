"use client";

/* Antares (心宿二), the desk's emblem, seen in total eclipse: a black disc with today's P&L set in it
   (the disc and the number are DOM, drawn by StarStage above the bloom, so the disc stays truly black), and the corona around it carrying the account:
   - how far and how bright the corona reaches: the size of today's move;
   - the prominences on the rim: today's P&L colour, more and taller the bigger the day;
   - the streamers stretched along one axis: leverage, round when there is none;
   - the thin ring further out: today's loss budget, the lit arc is what is left.
   It lights up from dark when it appears; a click (StarStage passes `flare`) sends a burst through the
   corona with a diamond-ring flash on the rim. Everything stands still with "reduce motion". */
import { Line } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { t } from "@/lib/i18n";

export type StarInput = { pnlPct: number; leverage: number; budgetLeft: number; money: string };

/** Disc radius as a share of the canvas height; StarStage sizes the number to fit it. */
export const DISC_SHARE = 0.25;

const CAM_Z = 7.6;
const FOV = 38;
// world radius that comes out at DISC_SHARE of the height from CAM_Z
const R = DISC_SHARE * 2 * CAM_Z * Math.tan(((FOV / 2) * Math.PI) / 180);
const SHEET = 4.6; // the corona sheet reaches this many radii from the centre

/* ---------------------------------------------------------------- GLSL */

// 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT)
const NOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm(vec3 p){float a=0.5,s=0.0;for(int i=0;i<5;i++){s+=a*snoise(p);p=p*2.03+vec3(1.7,9.2,4.1);a*=0.5;}return s;}
`;

const SHEET_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

const CORONA_FS = /* glsl */ `
uniform float uTime; uniform float uEnergy; uniform float uFlare; uniform float uLev; uniform float uBead; uniform float uBeadAngle;
uniform vec3 uMoney;
varying vec2 vUv;
${NOISE}
void main(){
  vec2 c = (vUv - 0.5) * 2.0 * ${SHEET.toFixed(1)};   // in disc radii
  float r = length(c);
  if (r < 0.985) discard;                              // the disc itself is drawn on top
  float t = uTime * 0.03;
  float a = atan(c.y, c.x);
  vec2 dir = vec2(cos(a), sin(a));
  // streamers stretch along the horizontal axis with leverage (as at solar minimum)
  float axis = mix(1.0, 0.15 + 1.9 * pow(abs(dir.x), 2.0), uLev);
  float reach = (0.35 + 1.25 * uEnergy + 1.1 * uFlare) * axis;
  float h = r - 1.0;
  // long streamers: angular noise, slowly evolving, finer filaments on top
  float streams = fbm(vec3(dir * 2.4, t * 1.5 + h * 0.18));
  float fine = snoise(vec3(dir * 13.0, h * 0.9 - t * 4.0));
  float plumes = 0.3 + 1.15 * smoothstep(-0.3, 0.5, streams) + 0.25 * fine;
  float outer = exp(-h / max(0.08, 0.5 * reach)) * plumes;
  // the bright inner corona hugging the rim
  float inner = exp(-h * 11.0) * (0.9 + 0.5 * streams);
  float glow = (inner * 1.25 + outer * 0.9) * (0.1 + 0.5 * uEnergy + 0.9 * uFlare);
  vec3 silver = mix(vec3(1.0, 0.975, 0.94), vec3(0.82, 0.87, 0.98), clamp(h / 2.6, 0.0, 1.0));
  vec3 col = silver * glow;
  // the chromosphere: a thin rim in today's colour
  float rim = exp(-h * 70.0) * (0.35 + 0.9 * uEnergy + uFlare);
  col += mix(vec3(1.0), uMoney, 0.75) * rim * 1.6;
  // prominences: loops and tongues of today's colour standing on the rim
  float pick = snoise(vec3(dir * 4.2, t * 0.35));
  float tall = (0.03 + 0.14 * uEnergy) * (0.4 + 0.6 * snoise(vec3(dir * 17.0, 3.0 + t)));
  float prom = smoothstep(0.3 - 0.25 * uEnergy, 0.65, pick) * exp(-h / max(0.006, tall)) * smoothstep(0.0, 0.004, h);
  float wisps = 0.6 + 0.4 * snoise(vec3(dir * 40.0, h * 30.0 - t * 6.0));
  col += uMoney * prom * wisps * (2.2 + 2.0 * uFlare);
  // the diamond ring: one bead of sunlight breaking past the rim, on a click
  vec2 bead = c - vec2(cos(uBeadAngle), sin(uBeadAngle)) * 1.025;
  float bd = dot(bead, bead);
  col += vec3(1.0, 0.99, 0.97) * uBead * (exp(-bd * 1600.0) * 7.0 + exp(-bd * 60.0) * 0.9);
  gl_FragColor = vec4(col, 1.0);  // added as is (additive blending); an alpha would square the faint outer corona away
}`;

// coronal dust: points that leave the rim along the streamers and fade
const DUST_VS = /* glsl */ `
uniform float uTime; uniform float uEnergy; uniform float uFlare; uniform float uLev; uniform float uPx;
attribute float aAngle; attribute float aSpeed; attribute float aPhase; attribute float aSize;
varying float vAlpha;
void main(){
  float life = fract(aPhase + uTime * aSpeed * (0.5 + 0.9 * uEnergy + 2.5 * uFlare));
  vec2 dir = vec2(cos(aAngle), sin(aAngle));
  float axis = mix(1.0, 0.15 + 1.9 * pow(abs(dir.x), 2.0), uLev);
  float d = ${R.toFixed(4)} * (1.02 + life * (0.6 + 1.4 * uEnergy) * axis);
  vec4 mv = modelViewMatrix * vec4(dir * d, 0.0, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = smoothstep(0.0, 0.1, life) * (1.0 - life) * (0.12 + 0.45 * uEnergy + uFlare);
  gl_PointSize = uPx * aSize;
}`;

const SKY_VS = /* glsl */ `
uniform float uTime; uniform float uPx; attribute float aSeed; varying float vAlpha;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = 0.2 + 0.5 * (0.5 + 0.5 * sin(uTime * (0.6 + aSeed * 1.7) + aSeed * 40.0)) * aSeed;
  gl_PointSize = uPx * (0.4 + aSeed * 0.8);
}`;

const DOT_FS = /* glsl */ `
varying float vAlpha;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c, c);
  if (d > 0.25) discard;
  float soft = exp(-d * 14.0);
  gl_FragColor = vec4(vec3(1.0, 0.985, 0.96) * soft, soft * vAlpha);
}`;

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

const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

function Scene({ input, flare: flareKey, reduced, small }: { input: StarInput; flare: number; reduced: boolean; small: boolean }) {
  const energy = Math.pow(Math.min(1, Math.abs(input.pnlPct) / 0.06), 0.6); // a 6% day is as wide as it gets; small days still differ
  const lev = Math.min(1, Math.max(0, input.leverage - 1)); // round at 1×, fully stretched at 2×
  const { size } = useThree();
  const px = Math.max(1.5, size.height * 0.006);

  const u = useMemo(
    () => ({
      uTime: { value: 0 },
      uEnergy: { value: 0 },
      uFlare: { value: 0 },
      uLev: { value: lev },
      uBead: { value: 0 },
      uBeadAngle: { value: 0.7 },
      uPx: { value: px },
      uMoney: { value: new THREE.Color(input.money) },
    }),
    // one set shared by every material; values are updated below and each frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    u.uLev.value = lev;
    u.uPx.value = px;
    u.uMoney.value.set(input.money);
  }, [u, lev, px, input.money]);

  // Materials are built here around the one uniforms object: given as a JSX prop, `uniforms` is copied
  // into each material, and the per-frame updates below would never reach the shaders.
  const mats = useMemo(() => {
    const additive = { transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending };
    return {
      corona: new THREE.ShaderMaterial({ uniforms: u, vertexShader: SHEET_VS, fragmentShader: CORONA_FS, ...additive }),
      dust: new THREE.ShaderMaterial({ uniforms: u, vertexShader: DUST_VS, fragmentShader: DOT_FS, ...additive }),
      sky: new THREE.ShaderMaterial({ uniforms: u, vertexShader: SKY_VS, fragmentShader: DOT_FS, ...additive }),
    };
  }, [u]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  const flare = useRef(0);
  const born = useRef<number | null>(null);
  useEffect(() => {
    if (!flareKey || reduced) return;
    flare.current = 1;
    u.uBeadAngle.value = Math.random() * Math.PI * 2;
  }, [flareKey, reduced, u]);

  const dust = useMemo(() => {
    const n = small ? 220 : 480;
    const r = rand(17);
    const ang = new Float32Array(n);
    const speed = new Float32Array(n);
    const phase = new Float32Array(n);
    const sz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      ang[i] = r() * Math.PI * 2;
      speed[i] = 0.03 + r() * 0.07;
      phase[i] = r();
      sz[i] = r() < 0.04 ? 1.8 : 0.5 + r() * 0.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aAngle", new THREE.BufferAttribute(ang, 1));
    g.setAttribute("aSpeed", new THREE.BufferAttribute(speed, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    g.setAttribute("aSize", new THREE.BufferAttribute(sz, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 20);
    return g;
  }, [small]);

  const sky = useMemo(() => {
    const n = small ? 260 : 600;
    const r = rand(5);
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos.set([(r() - 0.5) * 22, (r() - 0.5) * 12, -6 - r() * 4], i * 3);
      seed[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    return g;
  }, [small]);

  const companion = useRef<THREE.Mesh>(null);

  useFrame((state, dt) => {
    const time = reduced ? 30 : state.clock.elapsedTime;
    if (born.current === null) born.current = time;
    // the corona lights up from dark when the stage opens, as the number counts up
    const rise = reduced ? 1 : ease((time - born.current) / 2.2);
    u.uTime.value = time;
    u.uEnergy.value = energy * rise;
    flare.current = Math.max(0, flare.current - dt * 0.55);
    u.uFlare.value += (flare.current - u.uFlare.value) * Math.min(1, dt * 6);
    u.uBead.value = Math.pow(flare.current, 3);
    if (companion.current) {
      const a = time * 0.05 + 2.2;
      companion.current.position.set(Math.cos(a) * R * 3.4, Math.sin(a) * R * 1.1, -0.5);
    }
  });

  const budget = useMemo(() => {
    const ringR = R * 1.9;
    const pts = (from: number, to: number) =>
      Array.from({ length: 161 }, (_, i) => {
        const a = Math.PI / 2 - (from + (to - from) * (i / 160)) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * ringR, Math.sin(a) * ringR, 0.01);
      });
    return { all: pts(0, 1), left: input.budgetLeft > 0.002 ? pts(1 - input.budgetLeft, 1) : null };
  }, [input.budgetLeft]);

  return (
    <>
      <points geometry={sky} material={mats.sky} renderOrder={0} />
      <mesh ref={companion} renderOrder={1}>
        <sphereGeometry args={[R * 0.03, 24, 24]} />
        <meshBasicMaterial color={[1.4, 1.4, 1.5]} toneMapped={false} />
      </mesh>

      <mesh material={mats.corona} renderOrder={2}>
        <planeGeometry args={[2 * SHEET * R, 2 * SHEET * R]} />
      </mesh>
      <points geometry={dust} material={mats.dust} renderOrder={3} />

      <Line points={budget.all} color="#F2F2EE" lineWidth={1} transparent opacity={0.08} renderOrder={4} />
      {budget.left && <Line points={budget.left} color="#F2F2EE" lineWidth={1} transparent opacity={0.42} renderOrder={4} />}

    </>
  );
}

export default function AntaresStar({ input, flare = 0, label }: { input: StarInput; flare?: number; label?: string }) {
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    setSmall(window.innerWidth < 768);
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={box} className="absolute inset-0">
      <Canvas
        frameloop={visible ? "always" : "never"}
        camera={{ position: [0, 0, CAM_Z], fov: FOV, near: 0.1, far: 100 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        aria-label={label ?? t("心宿二日全食：黑盘中间是今日盈亏，日冕的亮度和伸展是今天的波动，边缘的日珥是盈亏颜色，冕流拉长是杠杆，外圈亮着的弧是今天还剩的亏损额度。点一下有耀斑。")}
      >
        <Scene input={input} flare={flare} reduced={reduced} small={small} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur intensity={0.9} luminanceThreshold={0.32} luminanceSmoothing={0.4} radius={0.72} />
          <Vignette eskil={false} offset={0.28} darkness={0.7} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
