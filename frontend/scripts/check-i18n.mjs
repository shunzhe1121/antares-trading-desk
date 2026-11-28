// Interface text check: Chinese only inside t("…") / msg("…"), and every key has an English entry
// with the same {placeholders}. A line marked `i18n-ignore` may hold Chinese data (backend values,
// the Chinese units themselves). Run: npm run check:i18n
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SKIP = ["app/lab", "components/lab", "components/bits", "lib/en.ts", "node_modules", ".next", "scripts"];
const CJK = /[一-鿿]/;
const CALL = /\b(?:t|msg)\(\s*"((?:[^"\\]|\\.)*)"/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = relative(root, p);
    if (SKIP.some((s) => rel === s || rel.startsWith(s + "/"))) continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(p);
  }
  return out;
}

const en = new Map();
for (const m of readFileSync(join(root, "lib/en.ts"), "utf8").matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",?\s*$/gm)) {
  en.set(JSON.parse(`"${m[1]}"`), JSON.parse(`"${m[2]}"`));
}

const errors = [];
const used = new Set();
for (const file of walk(root)) {
  const rel = relative(root, file);
  const raw = readFileSync(file, "utf8");
  const ignored = raw.split("\n").map((l) => l.includes("i18n-ignore"));
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  src.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(CALL)) {
      const key = JSON.parse(`"${m[1]}"`);
      used.add(key);
      if (!en.has(key)) errors.push(`${rel}:${i + 1}  missing English for "${key}"`);
    }
    if (ignored[i]) return;
    const rest = line.replace(CALL, "").replace(/(^|\s)\/\/.*$/, "");
    if (CJK.test(rest)) errors.push(`${rel}:${i + 1}  Chinese outside t(): ${line.trim().slice(0, 90)}`);
  });
}

const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
for (const [k, v] of en) {
  if (holes(k) !== holes(v)) errors.push(`lib/en.ts  placeholders differ: "${k}" → "${v}"`);
  if (!used.has(k)) errors.push(`lib/en.ts  unused entry "${k}"`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`\n${errors.length} problem(s)`);
  process.exit(1);
}
console.log(`i18n ok: ${en.size} entries`);
