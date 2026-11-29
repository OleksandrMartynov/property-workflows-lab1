// Аналіз клієнтського бандла (Лаб. 1): розміри JS-чанків у .next/static/chunks — сирі й gzip — і впізнавання великих
// бібліотек за сигнатурами в коді. Turbopack (Next 16) не підтримує @next/bundle-analyzer, тому рахуємо самі.
//   npm run build && node scripts/bundle-report.mjs [--top 10] [--md reports/bundle.md]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { safePath } from "./lib/cli-guard.mjs";

const { values } = parseArgs({ options: { top: { type: "string", default: "10" }, md: { type: "string" } } });
const dir = join(".next", "static", "chunks");

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".js")) files.push(p);
  }
})(dir);

const SIGNATURES = [
  ["three.js", /WebGLRenderer|three\.module/],
  ["react-dom", /__reactFiber|react-dom/],
  ["@react-three/fiber", /useFrame|react-three-fiber/],
  ["zod", /ZodError/],
];
const rows = files
  .map((f) => {
    const buf = readFileSync(f);
    const src = buf.toString();
    const lib = SIGNATURES.find(([, re]) => re.test(src))?.[0] ?? "";
    return { file: relative(dir, f), raw: buf.length, gz: gzipSync(buf).length, lib };
  })
  .sort((a, b) => b.raw - a.raw);

const kb = (n) => (n / 1024).toFixed(1);
const total = rows.reduce((s, r) => ({ raw: s.raw + r.raw, gz: s.gz + r.gz }), { raw: 0, gz: 0 });
const lines = [
  `Чанків: ${rows.length}, усього ${kb(total.raw)} КБ (gzip ${kb(total.gz)} КБ)`,
  "",
  "| Чанк | КБ | gzip, КБ | Бібліотека |",
  "|---|---:|---:|---|",
  ...rows.slice(0, Number(values.top)).map((r) => `| \`${r.file}\` | ${kb(r.raw)} | ${kb(r.gz)} | ${r.lib} |`),
];
console.log(lines.join("\n"));
if (values.md) writeFileSync(safePath(values.md), `${lines.join("\n")}\n`);
