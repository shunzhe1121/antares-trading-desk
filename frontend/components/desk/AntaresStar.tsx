"use client";

/* The desk's emblem: Antares at the heart of a nebula, drawn in the Hubble palette — the star has blown
   out a cavity of blue-glowing gas, and the walls of dust round it are traced by bright edges where they
   face the light. What it shows is the account:
   - the size of the cavity and how brightly it glows: today's move;
   - the colour of the edges: gold on a gain, silver-blue on a loss;
   - the faint ring round the star: today's loss budget, the lit arc is what is left.
   A wave of light runs out from the star when the stage opens and on every click (StarStage times the
   number's sheen to its arrival with WAVE_SPEED). The pointer tilts the cloud a little. It is one
   fragment shader on a plain WebGL canvas, drawn below device resolution to stay light. With "reduce
   motion" one still frame is drawn. */
import { useEffect, useRef } from "react";
import { t } from "@/lib/i18n";

export type StarInput = { pnlPct: number; budgetLeft: number };

/** Where the star sits, in units of the canvas height from its centre (x to the right, y up). */
export const CORE = { x: 0.24, y: 0.05 };
/** How fast the wave of light spreads, in canvas heights per second. */
export const WAVE_SPEED = 0.55;

const FRAG = /* glsl */ `precision highp float;
uniform vec2 uRes; uniform float uTime; uniform float uEnergy; uniform float uSign; uniform vec2 uCore;
uniform vec2 uMouse; uniform float uWave; uniform float uBudget;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash3(vec3 p){ p = fract(p*0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash3(i+vec3(0,0,0)),hash3(i+vec3(1,0,0)),f.x), mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x), mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y), f.z);
}
float fbm(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<6;i++){ s+=a*noise(p); p=p*2.03+vec3(3.1,1.7,5.3); a*=0.5; } return s; }

// one density field; everything is read off it: blue cavities, bright edges, dark dust
float field(vec2 p, float t){
  vec3 q = vec3(p, t);
  vec2 w = vec2(fbm(q*0.9 + vec3(0.0,0.0,1.0)), fbm(q*0.9 + vec3(5.2,1.3,2.0)));
  vec2 w2 = vec2(fbm(vec3(p*1.7 + w*2.0, t + 3.0)), fbm(vec3(p*1.7 + w*2.0 + 9.1, t + 3.0)));
  return fbm(vec3(p*1.25 + w2*1.6, t*0.7 + 7.0));
}

vec3 stars(vec2 uv){
  vec3 col = vec3(0.0);
  for (int k=0;k<3;k++){
    float sc = 70.0 + float(k)*110.0;
    vec2 g = uv*sc; vec2 id = floor(g); vec2 f = fract(g)-0.5;
    float h = hash(id + float(k)*7.0);
    if (h > 0.88) {
      vec2 o = vec2(hash(id + 3.1 + float(k)), hash(id + 9.7 + float(k)))-0.5;
      float d = length(f - o*0.7);
      float b = pow(hash(id + 21.0), 10.0)*2.0 + 0.05;
      col += mix(vec3(0.7,0.82,1.0), vec3(1.0,0.86,0.7), hash(id + 4.4)) * b * exp(-d*d*sc*2.5);
    }
  }
  return col;
}
float spikeStar(vec2 c, float s){
  float d = length(c);
  return (s*s*0.004)/(d*d + s*s*0.0012) + (exp(-abs(c.x)*240.0/s)*exp(-abs(c.y)*8.0/s) + exp(-abs(c.y)*240.0/s)*exp(-abs(c.x)*8.0/s))*0.8;
}

void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5*uRes) / uRes.y;
  float t = uTime * 0.01;
  vec2 c = uv - uCore;
  vec2 cf = c + uMouse*0.025;                       // the cloud sits a little nearer than the stars
  float warm = uSign > 0.0 ? 1.0 : 0.0;

  // the star blows out a cavity; the gas piles up in a ragged wall round it, thinning outside
  float reach = 0.4 + 0.3*uEnergy;
  float edgeN = fbm(vec3(cf*2.2, 4.0 + t));
  float rr = length(cf*vec2(0.85, 1.15)) * (0.8 + 0.5*edgeN);
  float wall = exp(-pow((rr - reach)/(reach*0.38), 2.0));
  float D = field(cf*1.6, t)*0.95 + (wall - 0.42)*0.32 - smoothstep(reach*0.7, 0.0, rr)*0.12;
  D += 0.05*(fbm(vec3(cf*9.0, 2.0)) - 0.5);

  // the wave of light running out from the star
  float waveR = uWave * ${WAVE_SPEED.toFixed(2)};
  float wave = exp(-pow((length(c) - waveR)/0.05, 2.0)) * exp(-uWave*0.55) * step(0.0, uWave);

  // muted, as in real narrow-band images: grey-cyan, not sky blue
  vec3 teal = vec3(0.2, 0.44, 0.58), deep = vec3(0.03, 0.08, 0.13);
  vec3 orange = vec3(1.0, 0.45, 0.07), gold = vec3(1.0, 0.82, 0.5);
  vec3 rimCol = mix(vec3(0.75, 0.85, 1.0), mix(orange, gold, 0.35), warm);
  float light = 1.0 / (1.0 + dot(c,c)*14.0);

  float cav = smoothstep(0.38, 0.55, D) * (1.0 - smoothstep(0.55, 0.66, D));
  // edges vary in width and strength along their length and burn brighter where they face the star
  float vary = fbm(vec3(cf*5.0, 6.0 + t));
  float rimW = 0.007 + 0.016*vary;
  float rim = exp(-pow((D - 0.62)/rimW, 2.0)) * (0.35 + 1.1*smoothstep(0.3, 0.7, vary));
  float e = 0.004;
  vec2 g = vec2(field((cf + vec2(e, 0.0))*1.6, t) - field((cf - vec2(e, 0.0))*1.6, t), field((cf + vec2(0.0, e))*1.6, t) - field((cf - vec2(0.0, e))*1.6, t));
  float facing = clamp(-dot(normalize(g + 1e-5), normalize(-c)), -1.0, 1.0) * 0.5 + 0.5;
  rim *= 0.45 + 0.9*facing;
  float rimWide = exp(-pow((D - 0.66)/0.06, 2.0)) * (0.4 + 0.8*facing);
  float dust = smoothstep(0.66, 0.8, D);

  vec3 col = vec3(0.0);
  float wisps = fbm(vec3(cf*7.0 + D*2.0, 9.0 + t));
  // the gas glows only in wisps and strands, with dark sky between them: thin, not a solid fill
  float strands = pow(1.0 - abs(2.0*fbm(vec3(cf*5.5 + D*1.5, 3.0 + t)) - 1.0), 7.0);
  float gas = smoothstep(0.42, 0.85, wisps) * 0.8 + strands * 0.7;
  vec3 blueCol = mix(deep, teal, 0.3 + 0.7*light) * gas;
  blueCol += vec3(0.5, 0.72, 0.82) * pow(wisps, 5.0) * 0.35 * light;
  col += blueCol * cav * (0.55 + 1.0*light + 1.5*wave);
  col += rimCol * strands * wall * 0.06 * (0.3 + light) * mix(0.4, 1.0, warm);
  col += rimCol * rim * (0.5 + 1.5*light + 4.0*wave);
  col += mix(orange, gold, light) * rimWide * 0.1 * (0.4 + light) * mix(0.25, 1.0, warm);
  col *= 0.55 + 0.6*uEnergy;
  float dustTex = fbm(vec3(cf*4.0, 12.0));
  vec3 bg = stars(uv + uMouse*0.008) * (1.0 - dust*0.55);   // the dust is thin: stars show through it
  col = col*(1.0 - dust*0.6) + mix(vec3(0.03, 0.018, 0.012), vec3(0.13, 0.065, 0.03), light) * dust * (0.3 + 0.8*dustTex) * mix(0.4, 1.0, warm) + bg;

  // Antares, flaring as a wave leaves it, and a few bright stars caught in the cloud
  float flash = 1.0 + 2.5*exp(-max(uWave, 0.0)*3.0)*step(0.0, uWave);
  col += vec3(1.0, 0.86, 0.68) * spikeStar(c, 1.0) * (0.55 + 0.5*uEnergy) * flash;
  col += vec3(0.75, 0.85, 1.0) * spikeStar(uv - uCore - vec2(-0.78, 0.24), 0.45);
  col += vec3(1.0, 0.9, 0.8) * spikeStar(uv - uCore - vec2(0.38, -0.36), 0.35);
  col += vec3(0.8, 0.88, 1.0) * spikeStar(c - vec2(0.12, 0.17), 0.3);

  // the loss budget: a hairline ring round the star, the lit arc is what is left
  float ringR = 0.2;
  float ring = exp(-pow((length(c) - ringR)/0.0016, 2.0));
  float ang = fract(0.25 - atan(c.y, c.x)/6.2831853);           // 0 at the top, clockwise
  col += vec3(1.0, 0.95, 0.9) * ring * (0.05 + 0.22*step(1.0 - uBudget, ang));

  col = 1.0 - exp(-col*1.35);
  gl_FragColor = vec4(col, 1.0);
}`;

const VERT = /* glsl */ `attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

/** pulse: bump it to send a wave of light out from the star. */
export default function AntaresStar({ input, pulse }: { input: StarInput; pulse: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ ...input, waveAt: -1e9 });
  useEffect(() => {
    live.current = { ...live.current, ...input };
  }, [input]);
  useEffect(() => {
    live.current.waveAt = performance.now();
  }, [pulse]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const gl = el.getContext("webgl", { antialias: false, premultipliedAlpha: false });
    if (!gl) return;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const u = { res: U("uRes"), time: U("uTime"), energy: U("uEnergy"), sign: U("uSign"), core: U("uCore"), mouse: U("uMouse"), wave: U("uWave"), budget: U("uBudget") };

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // a soft cloud does not need every device pixel: draw at most 1.25 per CSS pixel, scaled up
    const fit = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 1.25);
      el.width = Math.max(1, Math.round(el.clientWidth * scale));
      el.height = Math.max(1, Math.round(el.clientHeight * scale));
      gl.viewport(0, 0, el.width, el.height);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);

    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      mouse.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      mouse.ty = -((e.clientY - r.top) / r.height - 0.5) * 2;
    };
    el.addEventListener("pointermove", onMove);

    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(el);

    const born = performance.now();
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (!visible || now - last < 1000 / 40) return; // 40 fps is plenty for drifting gas
      last = now;
      const s = live.current;
      const energy = Math.pow(Math.min(1, Math.abs(s.pnlPct) / 0.06), 0.6);
      // the cloud swells from nothing to today's size while the number counts up
      const rise = reduced ? 1 : 1 - Math.pow(1 - Math.min(1, (now - born) / 2200), 3);
      mouse.x += (mouse.tx - mouse.x) * 0.05;
      mouse.y += (mouse.ty - mouse.y) * 0.05;
      gl.uniform2f(u.res, el.width, el.height);
      gl.uniform1f(u.time, reduced ? 20 : 20 + (now - born) / 1000);
      gl.uniform1f(u.energy, energy * rise);
      gl.uniform1f(u.sign, s.pnlPct >= 0 ? 1 : -1);
      gl.uniform2f(u.core, CORE.x, CORE.y);
      gl.uniform2f(u.mouse, mouse.x, mouse.y);
      gl.uniform1f(u.wave, reduced ? -1 : (now - s.waveAt) / 1000);
      gl.uniform1f(u.budget, s.budgetLeft);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    if (reduced) {
      // one still frame
      requestAnimationFrame((now) => {
        last = -1e9;
        draw(now);
        cancelAnimationFrame(raf);
      });
    } else raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      el.removeEventListener("pointermove", onMove);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);

  return (
    <canvas
      ref={canvas}
      className="absolute inset-0 h-full w-full"
      aria-label={t("心宿二星云：心宿二吹开的空腔里是发蓝光的气体，四周的尘埃壁被照亮的边缘，赚钱时是金色，亏钱时是银蓝色。空腔的大小和亮度是今天的涨跌幅，星外的细环亮着的弧是今天还剩的亏损额度。点一下，星会放出一圈光波。")}
    />
  );
}
