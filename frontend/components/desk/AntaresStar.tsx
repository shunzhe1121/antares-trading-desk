"use client";

/* Antares (心宿二), the desk's emblem, as a living star. What it shows is still the account:
   - size: net assets (log scale), so it grows slowly with the account;
   - surface activity and brightness: how big today's move is;
   - the stellar wind: a share of its particles carries today's P&L colour, more of them the bigger the day;
   - the dust disc: tilted by leverage, flat when there is none;
   - the thin ring facing you: today's loss budget, the lit arc is what is left.
   Drag to turn it; each pulse from StarStage (when the count ends and on every click) sets off a flare.
   Everything stands still with "reduce motion".

   Materials are built in useMemo around one uniforms object and passed with material={}: written as
   JSX, `uniforms` is copied into each material and the updates never reach the shaders. That was why
   this star once always looked the same, at full brightness, whatever the day. */
import { Billboard, Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { t } from "@/lib/i18n";

export type StarInput = { pnlPct: number; net: number; leverage: number; budgetLeft: number; money: string };

/* ---------------------------------------------------------------- shared GLSL */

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

/* ---------------------------------------------------------------- photosphere */

const SURFACE_VS = /* glsl */ `
uniform float uTime; uniform float uEnergy;
varying vec3 vLocal; varying vec3 vNormalW; varying vec3 vViewW;
${NOISE}
void main(){
  vLocal = normalize(position);
  // the surface breathes: low, slow swells, stronger on an active day
  float swell = snoise(vLocal*1.6 + vec3(0.0, uTime*0.05, 0.0)) * (0.012 + 0.02*uEnergy);
  vec3 p = position * (1.0 + swell);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewW = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SURFACE_FS = /* glsl */ `
uniform float uTime; uniform float uEnergy; uniform float uFlare;
varying vec3 vLocal; varying vec3 vNormalW; varying vec3 vViewW;
${NOISE}
void main(){
  vec3 p = vLocal;
  float t = uTime * (0.035 + 0.04*uEnergy);
  // large convection currents, warped so they swirl instead of drifting
  vec3 q = p*1.7 + vec3(0.0, t, t*0.6);
  float warp = fbm(q*1.2);
  float conv = fbm(q + warp*1.6);
  // granulation: bright cell centres, dark lanes between them
  // soft, large cells: a gas, not a rock
  float lanes = abs(snoise(p*7.0 + vec3(t*3.0, -t*2.0, t)));
  float gran = smoothstep(0.0, 0.45, lanes);
  // a few slow dark spots
  float spots = smoothstep(0.55, 0.72, fbm(p*2.4 + vec3(4.0, t*0.25, 1.0)));
  float heat = clamp(0.55 + 0.55*conv, 0.0, 1.0) * mix(0.85, 1.0, gran) * (1.0 - 0.35*spots);
  vec3 ember = vec3(0.95, 0.6, 0.34);   // cooler gas glows orange, hot cells near white: it emits light
  vec3 white = vec3(1.0, 0.95, 0.86);
  vec3 col = mix(ember, white, heat);
  // limb darkening, warmer and dimmer at the edge like a real star
  float mu = clamp(dot(vNormalW, vViewW), 0.0, 1.0);
  col *= mix(vec3(0.9, 0.55, 0.35), vec3(1.0), pow(mu, 0.6)) * pow(mu, 0.22);
  col *= (0.72 + 0.35*uEnergy + 1.2*uFlare) * mix(0.85, 1.1, pow(mu, 1.4));
  // the edge is glowing gas thinning into the corona, not the rim of a solid ball
  col += vec3(1.0, 0.62, 0.36) * pow(1.0 - mu, 2.2) * (0.45 + 0.4*uEnergy);
  gl_FragColor = vec4(col, 1.0);
}`;

/* ---------------------------------------------------------------- corona (a camera-facing sheet) */

const CORONA_FS = /* glsl */ `
uniform float uTime; uniform float uEnergy; uniform float uFlare; uniform float uR;
varying vec2 vUv;
${NOISE}
void main(){
  vec2 c = (vUv - 0.5) * 2.0;         // -1..1 across the sheet
  float r = length(c) * 4.0;           // in star radii: the sheet is 8 radii wide
  if (r < 0.82) discard;   // starts inside the limb, drawn over it: the edge dissolves into glow
  float a = atan(c.y, c.x);
  float t = uTime * 0.05;
  // streamers: angular noise stretched outwards
  float rays = fbm(vec3(cos(a)*2.2, sin(a)*2.2, r*0.55 - t*2.0));
  float fine = snoise(vec3(cos(a)*9.0, sin(a)*9.0, r*1.4 - t*5.0));
  float h = max(r - 1.0, 0.0);
  float fall = exp(-h * (2.6 - 0.9*uEnergy - 0.8*uFlare));
  float glow = fall * (0.55 + 0.55*rays + 0.18*fine) + exp(-h*9.0)*0.9;
  glow *= smoothstep(0.82, 1.02, r);   // fade in across the limb
  glow *= 0.32 + 0.6*uEnergy + 1.3*uFlare;
  vec3 col = mix(vec3(1.0, 0.74, 0.5), vec3(1.0, 0.92, 0.84), clamp(fall*1.3, 0.0, 1.0));
  gl_FragColor = vec4(col * glow, glow);
}`;

const SHEET_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

/* ---------------------------------------------------------------- particles */

const WIND_VS = /* glsl */ `
uniform float uTime; uniform float uR; uniform float uEnergy; uniform float uFlare; uniform float uPx;
attribute vec3 aDir; attribute float aSpeed; attribute float aPhase; attribute float aTone;
varying float vAlpha; varying float vTone;
void main(){
  float life = fract(aPhase + uTime * aSpeed * (0.6 + 0.8*uEnergy + 2.0*uFlare));
  float d = uR * (1.02 + life * 3.2);
  // bend with the star's spin, more the further out
  float twist = life * 0.9;
  vec3 dir = aDir;
  float c = cos(twist), s = sin(twist);
  dir = vec3(dir.x*c - dir.z*s, dir.y, dir.x*s + dir.z*c);
  vec4 mv = modelViewMatrix * vec4(dir * d, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = smoothstep(0.0, 0.08, life) * (1.0 - life) * (0.55 + 0.45*uEnergy);
  vTone = aTone;
  gl_PointSize = uPx * (1.0 + aTone*0.6) * (1.6 - life) / -mv.z;
}`;

const DOT_FS = /* glsl */ `
uniform vec3 uMoney; varying float vAlpha; varying float vTone;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = dot(c,c);
  if (d > 0.25) discard;
  float soft = exp(-d * 14.0);
  vec3 col = mix(vec3(1.0, 0.98, 0.95), uMoney * 1.6, vTone);
  gl_FragColor = vec4(col * soft, soft * vAlpha);
}`;

const DISC_VS = /* glsl */ `
uniform float uTime; uniform float uPx;
attribute float aRadius; attribute float aAngle; attribute float aLift; attribute float aBright;
varying float vAlpha; varying float vTone;
void main(){
  float w = 0.55 / pow(aRadius, 1.5);              // Kepler: inner dust runs faster
  float a = aAngle + uTime * w;
  vec3 p = vec3(cos(a)*aRadius, aLift, sin(a)*aRadius);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = aBright; vTone = 0.0;
  gl_PointSize = uPx * (0.6 + aBright) / -mv.z;
}`;

const LOOP_VS = /* glsl */ `
uniform float uTime; uniform float uPx; uniform float uFlare;
attribute vec3 aA; attribute vec3 aC; attribute vec3 aB; attribute float aPhase; attribute float aSpeed;
varying float vAlpha; varying float vTone;
void main(){
  float k = fract(aPhase + uTime * aSpeed * (1.0 + 3.0*uFlare));
  vec3 p = mix(mix(aA, aC, k), mix(aC, aB, k), k);  // along a magnetic loop
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = sin(k * 3.14159) * 0.9; vTone = 0.0;
  gl_PointSize = uPx * 1.3 / -mv.z;
}`;

const SKY_VS = /* glsl */ `
uniform float uTime; uniform float uPx; attribute float aSeed; varying float vAlpha; varying float vTone;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = 0.25 + 0.6 * (0.5 + 0.5*sin(uTime*(0.6 + aSeed*1.7) + aSeed*40.0)) * aSeed;
  vTone = 0.0;
  gl_PointSize = uPx * (0.35 + aSeed*0.9) / -mv.z;
}`;

/* ---------------------------------------------------------------- the scene */

const rand = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

function randomDir(r: () => number) {
  const u = r() * 2 - 1;
  const th = r() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return new THREE.Vector3(s * Math.cos(th), u, s * Math.sin(th));
}

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => setR(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  return r;
}

function Scene({ input, pulse, reduced, small }: { input: StarInput; pulse: number; reduced: boolean; small: boolean }) {
  const R = 1.2 * Math.min(1.3, Math.max(0.75, 0.95 + 0.17 * Math.log10(Math.max(input.net, 1e4) / 3e5)));
  const energy = Math.pow(Math.min(1, Math.abs(input.pnlPct) / 0.06), 0.6); // a 6% day is as wild as it gets; small days still differ
  const tilt = Math.min(0.75, Math.max(0, (input.leverage - 1) * 0.7)); // radians; flat at no leverage
  const { size } = useThree();
  const px = size.height * 0.028; // point size scale: about 3 px for a dot at the star's distance

  const u = useMemo(
    () => ({
      uTime: { value: 0 },
      uEnergy: { value: energy },
      uFlare: { value: 0 },
      uR: { value: R },
      uPx: { value: px },
      uMoney: { value: new THREE.Color(input.money) },
    }),
    // one set shared by every material; values are updated below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const mats = useMemo(() => {
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
    const m = (vertexShader: string, fragmentShader: string, extra = {}) => new THREE.ShaderMaterial({ uniforms: u, vertexShader, fragmentShader, ...extra });
    return {
      sky: m(SKY_VS, DOT_FS, additive),
      disc: m(DISC_VS, DOT_FS, additive),
      corona: m(SHEET_VS, CORONA_FS, { ...additive, depthTest: false }), // drawn over the limb, see CORONA_FS
      surface: m(SURFACE_VS, SURFACE_FS),
      loops: m(LOOP_VS, DOT_FS, additive),
      wind: m(WIND_VS, DOT_FS, additive),
    };
  }, [u]);
  useEffect(() => () => Object.values(mats).forEach((x) => x.dispose()), [mats]);
  const energyRef = useRef(energy);
  useEffect(() => {
    energyRef.current = energy;
  }, [energy]);
  useEffect(() => {
    u.uR.value = R;
    u.uPx.value = px;
    u.uMoney.value.set(input.money);
  }, [u, R, px, input.money]);

  // stellar wind: the bigger the day, the more of it carries the day's colour
  const wind = useMemo(() => {
    const n = small ? 900 : 2200;
    const r = rand(7);
    const dir = new Float32Array(n * 3);
    const speed = new Float32Array(n);
    const phase = new Float32Array(n);
    const tone = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = randomDir(r);
      dir.set([d.x, d.y, d.z], i * 3);
      speed[i] = 0.05 + r() * 0.09;
      phase[i] = r();
      tone[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aDir", new THREE.BufferAttribute(dir, 3));
    g.setAttribute("aSpeed", new THREE.BufferAttribute(speed, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    g.setAttribute("aTone", new THREE.BufferAttribute(tone, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
    return g;
  }, [small]);
  useEffect(() => {
    // tone is 1 for the share that carries the P&L colour, 0 for the rest
    const share = Math.min(0.65, 0.08 + energy * 0.6);
    const a = wind.getAttribute("aTone") as THREE.BufferAttribute;
    const seeds = rand(11);
    for (let i = 0; i < a.count; i++) a.setX(i, seeds() < share ? 1 : 0);
    a.needsUpdate = true;
  }, [wind, energy]);

  // dust disc in two bands with a gap, Keplerian
  const disc = useMemo(() => {
    const n = small ? 2200 : 5200;
    const r = rand(23);
    const rad = new Float32Array(n);
    const ang = new Float32Array(n);
    const lift = new Float32Array(n);
    const bright = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const band = r() < 0.62 ? [1.75, 2.45] : [2.75, 3.6];
      rad[i] = R * (band[0] + Math.pow(r(), 0.8) * (band[1] - band[0]));
      ang[i] = r() * Math.PI * 2;
      lift[i] = (r() - 0.5) * 0.06 * rad[i];
      bright[i] = r() < 0.04 ? 0.9 + r() * 0.6 : 0.12 + r() * 0.35;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aRadius", new THREE.BufferAttribute(rad, 1));
    g.setAttribute("aAngle", new THREE.BufferAttribute(ang, 1));
    g.setAttribute("aLift", new THREE.BufferAttribute(lift, 1));
    g.setAttribute("aBright", new THREE.BufferAttribute(bright, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
    return g;
  }, [small, R]);

  // magnetic loops on the surface, with plasma running along them
  const loops = useMemo(() => {
    const r = rand(41);
    const arcs: { a: THREE.Vector3; c: THREE.Vector3; b: THREE.Vector3 }[] = [];
    for (let i = 0; i < 7; i++) {
      const foot = randomDir(r);
      const side = randomDir(r).cross(foot).normalize();
      const span = 0.28 + r() * 0.3;
      const a = foot.clone().applyAxisAngle(side, -span / 2).multiplyScalar(R * 0.99);
      const b = foot.clone().applyAxisAngle(side, span / 2).multiplyScalar(R * 0.99);
      const c = foot.clone().multiplyScalar(R * (1.35 + r() * 0.45));
      arcs.push({ a, c, b });
    }
    const per = small ? 70 : 140;
    const n = arcs.length * per;
    const A = new Float32Array(n * 3);
    const Cc = new Float32Array(n * 3);
    const B = new Float32Array(n * 3);
    const ph = new Float32Array(n);
    const sp = new Float32Array(n);
    arcs.forEach((arc, j) => {
      for (let k = 0; k < per; k++) {
        const i = j * per + k;
        A.set(arc.a.toArray(), i * 3);
        Cc.set(arc.c.toArray(), i * 3);
        B.set(arc.b.toArray(), i * 3);
        ph[i] = r();
        sp[i] = (0.08 + r() * 0.12) * (r() < 0.5 ? 1 : -1);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aA", new THREE.BufferAttribute(A, 3));
    g.setAttribute("aC", new THREE.BufferAttribute(Cc, 3));
    g.setAttribute("aB", new THREE.BufferAttribute(B, 3));
    g.setAttribute("aPhase", new THREE.BufferAttribute(ph, 1));
    g.setAttribute("aSpeed", new THREE.BufferAttribute(sp, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
    return { g, arcs };
  }, [small, R]);

  const sky = useMemo(() => {
    const n = small ? 700 : 1600;
    const r = rand(5);
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = randomDir(r).multiplyScalar(30 + r() * 25);
      pos.set([d.x, d.y, d.z], i * 3);
      seed[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    return g;
  }, [small]);

  const star = useRef<THREE.Group>(null);
  const companion = useRef<THREE.Group>(null);
  const shock = useRef<THREE.Mesh>(null);
  const flare = useRef(0);
  const shockAge = useRef(9);

  useEffect(() => {
    if (!pulse || reduced) return;
    flare.current = 1;
    shockAge.current = 0;
  }, [pulse, reduced]);

  const born = useRef<number | null>(null);
  useFrame((state, dt) => {
    const time = reduced ? 30 : state.clock.elapsedTime;
    u.uTime.value = time;
    // the star wakes to today's activity while the number counts up
    if (born.current === null) born.current = time;
    const rise = reduced ? 1 : 1 - Math.pow(1 - Math.min(1, (time - born.current) / 2.0), 3);
    u.uEnergy.value = energyRef.current * rise;
    flare.current = Math.max(0, flare.current - dt * 0.45);
    const target = flare.current;
    u.uFlare.value += (target - u.uFlare.value) * Math.min(1, dt * 4);
    if (!reduced && star.current) star.current.rotation.y += dt * 0.05;
    if (companion.current) {
      const a = time * 0.11;
      companion.current.position.set(Math.cos(a) * R * 4.6, Math.sin(a * 0.9) * R * 0.9, Math.sin(a) * R * 4.6);
    }
    if (shock.current) {
      shockAge.current += dt;
      const k = shockAge.current;
      shock.current.visible = k < 2.2;
      const s = R * (1.05 + k * 2.6);
      shock.current.scale.set(s, s, s);
      (shock.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.55 * (1 - k / 2.2));
    }
  });

  const budget = useMemo(() => {
    const pts = (from: number, to: number) => Array.from({ length: 129 }, (_, i) => {
      const a = Math.PI / 2 - (from + (to - from) * (i / 128)) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * R * 1.62, Math.sin(a) * R * 1.62, 0);
    });
    return { all: pts(0, 1), left: input.budgetLeft > 0.002 ? pts(1 - input.budgetLeft, 1) : null };
  }, [R, input.budgetLeft]);

  return (
    <>
      <points geometry={sky} material={mats.sky} />

      <group position={[0, 0.35, 0]}>
        {/* the loss budget, always facing you */}
        <Billboard>
          <Line points={budget.all} color="#F2F2EE" lineWidth={1} transparent opacity={0.12} />
          {budget.left && <Line points={budget.left} color="#ffffff" lineWidth={1.3} transparent opacity={0.45} />}
        </Billboard>

        <group rotation={[tilt, 0, tilt * 0.35]}>
          <points geometry={disc} material={mats.disc} />
        </group>

        <Billboard>
          <mesh renderOrder={2} material={mats.corona}>
            <planeGeometry args={[8 * R, 8 * R]} />
          </mesh>
          <mesh ref={shock} visible={false}>
            <ringGeometry args={[0.97, 1.0, 128]} />
            <meshBasicMaterial color="#ffffff" transparent depthWrite={false} blending={THREE.AdditiveBlending} />
          </mesh>
        </Billboard>

        <group ref={star}>
          <mesh material={mats.surface}>
            <sphereGeometry args={[R, 128, 128]} />
          </mesh>
          <points geometry={loops.g} material={mats.loops} />
        </group>

        <points geometry={wind} material={mats.wind} />

        {/* Antares B, the small hot companion */}
        <group ref={companion}>
          <mesh>
            <sphereGeometry args={[R * 0.055, 32, 32]} />
            <meshBasicMaterial color={[1.05, 1.08, 1.15]} toneMapped={false} />
          </mesh>
        </group>
      </group>
    </>
  );
}

/** pulse: bump it to set off a flare. */
export default function AntaresStar({ input, pulse, label }: { input: StarInput; pulse: number; label?: string }) {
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
        camera={{ position: [0, 0.9, 7.6], fov: 38, near: 0.1, far: 200 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        aria-label={label ?? t("心宿二：大小是净资产，亮度和星风是今天的盈亏，尘盘倾斜是杠杆，外圈亮着的弧是今天还剩的亏损额度。可拖动，点一下有耀斑。")}
      >
        <Scene input={input} pulse={pulse} reduced={reduced} small={small} />
        <OrbitControls enablePan={false} enableZoom={false} autoRotate={!reduced} autoRotateSpeed={0.35} enableDamping dampingFactor={0.06} minPolarAngle={Math.PI * 0.28} maxPolarAngle={Math.PI * 0.68} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur intensity={0.8} luminanceThreshold={0.62} luminanceSmoothing={0.35} radius={0.75} />
          <Vignette eskil={false} offset={0.25} darkness={0.75} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
