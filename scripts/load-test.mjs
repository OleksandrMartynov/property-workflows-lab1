// Навантажувальний тест (autocannon) для аналізу продуктивності: кожен сценарій — окремий прогін з тими самими
// параметрами; результат — таблиця в консолі й JSON у reports/load/. Cookie сесії менеджера підписується тим самим
// SESSION_SECRET, що й у застосунку (src/lib/db/session.ts), тож тест бачить сторінки як справжній користувач.
//
//   npm run load -- --url http://localhost:3000 --duration 20 --connections 10
//   npm run load -- --scenario runs,templates
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { localUrl, safePath } from "./lib/cli-guard.mjs";
import autocannon from "autocannon";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: process.env.LOAD_URL ?? "http://localhost:3000" },
    duration: { type: "string", default: "15" },
    connections: { type: "string", default: "10" },
    scenario: { type: "string", default: "" },
    user: { type: "string", default: "a0000000-0000-0000-0000-000000000002" }, // manager.a@example.test
    out: { type: "string", default: join("reports", "load") },
  },
});

const secret = process.env.SESSION_SECRET?.trim() || "dev-only-session-secret-change-me";
function sessionCookie(userId) {
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `pw_session=${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

const cookie = sessionCookie(values.user);
const base = localUrl(values.url);

/** id першого запуску зі сторінки /runs — для сценарію сторінки запуску. */
async function firstRunId() {
  const html = await (await fetch(`${base}/runs`, { headers: { cookie } })).text();
  return /\/runs\/([0-9a-f-]{36})/.exec(html)?.[1] ?? null;
}

const runId = await firstRunId();
const SCENARIOS = {
  health: { path: "/api/health", auth: false, note: "health-check: 1 запит до бази" },
  home: { path: "/", auth: true, note: "головна: мої задачі, лічильники запусків" },
  runs: { path: "/runs", auth: true, note: "список запусків (50 на сторінку) + прогрес" },
  run: { path: runId ? `/runs/${runId}` : "/runs", auth: true, note: "сторінка запуску: задачі, документи" },
  templates: { path: "/templates", auth: true, note: "шаблони: поточні версії" },
  metrics: { path: "/metrics", auth: false, note: "експорт метрик Prometheus" },
};

const selected = values.scenario ? values.scenario.split(",").map((s) => s.trim()) : Object.keys(SCENARIOS);
const results = [];

for (const name of selected) {
  const s = SCENARIOS[name];
  if (!s) throw new Error(`Невідомий сценарій: ${name}`);
  const result = await autocannon({
    url: base + s.path,
    connections: Number(values.connections),
    duration: Number(values.duration),
    headers: s.auth ? { cookie } : {},
  });
  const row = {
    scenario: name,
    path: s.path.replace(/[0-9a-f-]{36}/, "[id]"),
    note: s.note,
    requests: result.requests.total,
    rps: Math.round(result.requests.average * 10) / 10,
    latency_p50_ms: result.latency.p50,
    latency_p90_ms: result.latency.p90,
    latency_p99_ms: result.latency.p99,
    latency_max_ms: result.latency.max,
    throughput_kbps: Math.round(result.throughput.average / 1024),
    non2xx: result.non2xx,
    errors: result.errors,
    timeouts: result.timeouts,
  };
  results.push(row);
  console.log(`${name.padEnd(10)} ${String(row.rps).padStart(8)} rps  p50 ${row.latency_p50_ms} ms  p99 ${row.latency_p99_ms} ms  non2xx ${row.non2xx}`);
}

const outDir = safePath(values.out);
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `load-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ url: base, duration: Number(values.duration), connections: Number(values.connections), results }, null, 2));
console.table(results.map((r) => ({ ...r, note: undefined })));
console.log(`Результат: ${file}`);
