// Зведення профілю CPU (.cpuprofile з `node --cpu-prof`): самочас (self time) функцій і розподіл за шарами
// (застосунок, Next.js/React, PGlite, Node.js, GC/idle). Відкрити сам профіль можна в Chrome DevTools → Performance
// або на https://www.speedscope.app.
//   npm run profile:summary -- reports/profiles/CPU.*.cpuprofile [--top 25] [--md out.md]
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { safePath } from "./lib/cli-guard.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { top: { type: "string", default: "25" }, md: { type: "string" }, json: { type: "string" } },
});

function latestProfile(dir = join("reports", "profiles")) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".cpuprofile")).map((f) => join(dir, f));
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

const file = safePath(positionals[0] ?? latestProfile());
const profile = JSON.parse(readFileSync(file, "utf8"));
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
const totalUs = profile.endTime - profile.startTime;

function layer(url, name) {
  if (name === "(garbage collector)") return "GC";
  if (name === "(idle)") return "idle";
  if (name === "(program)" || !url) return "V8/native";
  if (url.startsWith("wasm://") || url.includes("@electric-sql/pglite")) return "PGlite (Postgres WASM)";
  if (/node_modules\/(next|react|react-dom|scheduler)\//.test(url) || url.includes("/.next/server/chunks/") && url.includes("node_modules")) return "Next.js / React";
  if (url.includes("/.next/server/")) return "застосунок (зібраний код)";
  if (url.includes("node_modules")) return "інші пакети";
  if (url.startsWith("node:")) return "Node.js core";
  return "застосунок";
}

const fns = new Map();
const layers = new Map();
for (const [id, us] of self) {
  const node = byId.get(id);
  const { functionName, url, lineNumber } = node.callFrame;
  const name = functionName || "(anonymous)";
  const short = url.replace(/^.*node_modules\//, "").replace(/^.*\/\.next\//, ".next/").replace(/^file:\/\/.*?\/(src|server\.mjs)/, "$1");
  const key = `${name} ${short}:${lineNumber + 1}`;
  fns.set(key, (fns.get(key) ?? 0) + us);
  const l = layer(url, name);
  layers.set(l, (layers.get(l) ?? 0) + us);
}

const pct = (us) => ((100 * us) / totalUs).toFixed(1);
const ms = (us) => (us / 1000).toFixed(1);
const top = [...fns].sort((a, b) => b[1] - a[1]).slice(0, Number(values.top));
const layerRows = [...layers].sort((a, b) => b[1] - a[1]);

const lines = [
  `Профіль: ${file}`,
  `Тривалість: ${ms(totalUs)} мс, семплів: ${profile.samples.length}`,
  "",
  "| Шар | Самочас, мс | % |",
  "|---|---:|---:|",
  ...layerRows.map(([l, us]) => `| ${l} | ${ms(us)} | ${pct(us)} |`),
  "",
  `| # | Функція (файл:рядок) | Самочас, мс | % |`,
  "|---:|---|---:|---:|",
  ...top.map(([k, us], i) => `| ${i + 1} | \`${k.slice(0, 110)}\` | ${ms(us)} | ${pct(us)} |`),
];
console.log(lines.join("\n"));
if (values.md) writeFileSync(safePath(values.md), lines.join("\n") + "\n");
if (values.json) {
  writeFileSync(safePath(values.json), JSON.stringify({ file, totalMs: totalUs / 1000, layers: Object.fromEntries(layerRows.map(([l, us]) => [l, us / 1000])), top: top.map(([k, us]) => ({ fn: k, selfMs: us / 1000 })) }, null, 2));
}
