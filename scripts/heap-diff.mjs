// Порівняння двох heap snapshot V8 (Лаб. 1, пошук витоків пам'яті): сумарний self size і кількість об'єктів
// за типом і конструктором, найбільші прирости між знімками.
//   node --max-old-space-size=8192 scripts/heap-diff.mjs a.heapsnapshot b.heapsnapshot [--md out.md] [--top 15]
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { safePath } from "./lib/cli-guard.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { md: { type: "string" }, top: { type: "string", default: "15" } },
});
const [fileA, fileB] = positionals;
if (!fileA || !fileB) {
  console.error("usage: heap-diff.mjs a.heapsnapshot b.heapsnapshot [--md out.md]");
  process.exit(1);
}

/** Агрегати за ключем «тип:ім'я» (для object/closure — ім'я конструктора). */
function summarize(file) {
  const snap = JSON.parse(readFileSync(safePath(file), "utf8"));
  const { node_fields: fields, node_types: types } = snap.snapshot.meta;
  const stride = fields.length;
  const iType = fields.indexOf("type");
  const iName = fields.indexOf("name");
  const iSize = fields.indexOf("self_size");
  const typeNames = types[iType];
  const groups = new Map();
  let total = 0;
  let count = 0;
  for (let i = 0; i < snap.nodes.length; i += stride) {
    const type = typeNames[snap.nodes[i + iType]];
    const size = snap.nodes[i + iSize];
    const name = type === "object" || type === "closure" ? snap.strings[snap.nodes[i + iName]] : `(${type})`;
    const key = `${name}`;
    const g = groups.get(key) ?? { size: 0, count: 0 };
    g.size += size;
    g.count += 1;
    groups.set(key, g);
    total += size;
    count += 1;
  }
  return { groups, total, count };
}

const a = summarize(fileA);
const b = summarize(fileB);
const keys = new Set([...a.groups.keys(), ...b.groups.keys()]);
const rows = [...keys]
  .map((k) => {
    const x = a.groups.get(k) ?? { size: 0, count: 0 };
    const y = b.groups.get(k) ?? { size: 0, count: 0 };
    return { key: k, sizeA: x.size, sizeB: y.size, dSize: y.size - x.size, dCount: y.count - x.count };
  })
  .sort((p, q) => q.dSize - p.dSize);

const mb = (n) => (n / 1048576).toFixed(2);
const top = Number(values.top);
const lines = [
  `Знімки: ${basename(fileA)} → ${basename(fileB)}`,
  "",
  `Усього: ${mb(a.total)} МБ (${a.count} об'єктів) → ${mb(b.total)} МБ (${b.count} об'єктів), Δ ${mb(b.total - a.total)} МБ`,
  "",
  "| Тип / конструктор | Було, МБ | Стало, МБ | Δ, МБ | Δ об'єктів |",
  "|---|---:|---:|---:|---:|",
  ...rows.slice(0, top).map((r) => `| \`${r.key.slice(0, 60)}\` | ${mb(r.sizeA)} | ${mb(r.sizeB)} | ${mb(r.dSize)} | ${r.dCount} |`),
];
console.log(lines.join("\n"));
if (values.md) writeFileSync(safePath(values.md), `${lines.join("\n")}\n`);
