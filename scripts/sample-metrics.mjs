// Базовий аналіз продуктивності без Prometheus: раз на секунду читає /metrics застосунку і (на Linux) /proc/<pid> —
// CPU, пам'ять, I/O диска, event loop lag, GC, кількість запитів — і пише часовий ряд у CSV.
//   node scripts/sample-metrics.mjs --url http://localhost:3000 --pid <PID> --seconds 60 --out reports/perf/baseline.csv
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { localUrl, safePath, safePid } from "./lib/cli-guard.mjs";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    pid: { type: "string" },
    seconds: { type: "string", default: "60" },
    interval: { type: "string", default: "1000" },
    out: { type: "string", default: "reports/perf/samples.csv" },
  },
});

const BASE = localUrl(values.url);
const CLK_TCK = 100; // типове значення USER_HZ на Linux

/** Значення метрики Prometheus (сума всіх серій із цим іменем, опційно — з фільтром міток). */
function metric(text, name, filter = "") {
  let sum = 0;
  let found = false;
  for (const line of text.split("\n")) {
    if (!line.startsWith(name) || line.startsWith("#")) continue;
    const rest = line.slice(name.length);
    if (!(rest.startsWith("{") || rest.startsWith(" "))) continue;
    if (filter && !line.includes(filter)) continue;
    sum += Number(line.trim().split(/\s+/).at(-1));
    found = true;
  }
  return found ? sum : null;
}

function proc(rawPid) {
  const pid = safePid(rawPid);
  if (!pid || !existsSync(`/proc/${pid}/stat`)) return {};
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
  const io = Object.fromEntries(
    readFileSync(`/proc/${pid}/io`, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split(": ").map((x, i) => (i ? Number(x) : x))),
  );
  return {
    cpu_ticks: Number(stat[11]) + Number(stat[12]), // utime + stime
    threads: Number(stat[17]),
    read_bytes: io.read_bytes,
    write_bytes: io.write_bytes,
    rchar: io.rchar,
    wchar: io.wchar,
  };
}

const rows = [];
let prev = null;
const started = Date.now();
const until = started + Number(values.seconds) * 1000;

while (Date.now() < until) {
  const t = Date.now();
  let text = "";
  try {
    text = await (await fetch(`${BASE}/metrics`)).text();
  } catch {
    // застосунок ще не готовий — пропускаємо семпл
  }
  const p = proc(values.pid);
  const cur = {
    t,
    cpu_s: metric(text, "process_cpu_seconds_total"),
    rss: metric(text, "process_resident_memory_bytes"),
    heap_used: metric(text, "nodejs_heap_size_used_bytes"),
    heap_total: metric(text, "nodejs_heap_size_total_bytes"),
    external: metric(text, "nodejs_external_memory_bytes"),
    el_p99: metric(text, "nodejs_eventloop_lag_p99_seconds"),
    el_mean: metric(text, "nodejs_eventloop_lag_mean_seconds"),
    gc_s: metric(text, "nodejs_gc_duration_seconds_sum"),
    http_total: metric(text, "http_requests_total"),
    http_pages: (metric(text, "http_requests_total") ?? 0) - (metric(text, "http_requests_total", 'route="/_next/static"') ?? 0),
    db_s: metric(text, "db_query_duration_seconds_sum"),
    db_count: metric(text, "db_query_duration_seconds_count"),
    db_wait_s: metric(text, "db_lock_wait_seconds_sum"),
    ...p,
  };
  if (prev && cur.cpu_s !== null) {
    const dt = (cur.t - prev.t) / 1000;
    rows.push({
      sec: ((cur.t - started) / 1000).toFixed(1),
      cpu_pct: ((100 * (cur.cpu_s - prev.cpu_s)) / dt).toFixed(1),
      rss_mb: (cur.rss / 2 ** 20).toFixed(1),
      heap_used_mb: (cur.heap_used / 2 ** 20).toFixed(1),
      heap_total_mb: (cur.heap_total / 2 ** 20).toFixed(1),
      external_mb: (cur.external / 2 ** 20).toFixed(1),
      eventloop_p99_ms: (cur.el_p99 * 1000).toFixed(2),
      gc_ms_per_s: ((1000 * (cur.gc_s - prev.gc_s)) / dt).toFixed(2),
      rps: ((cur.http_pages - prev.http_pages) / dt).toFixed(1),
      db_ms_per_s: ((1000 * (cur.db_s - prev.db_s)) / dt).toFixed(1),
      db_qps: ((cur.db_count - prev.db_count) / dt).toFixed(1),
      db_wait_ms_per_s: ((1000 * (cur.db_wait_s - prev.db_wait_s)) / dt).toFixed(1),
      disk_read_kb_s: cur.read_bytes !== undefined ? ((cur.read_bytes - prev.read_bytes) / 1024 / dt).toFixed(1) : "",
      disk_write_kb_s: cur.write_bytes !== undefined ? ((cur.write_bytes - prev.write_bytes) / 1024 / dt).toFixed(1) : "",
      io_read_kb_s: cur.rchar !== undefined ? ((cur.rchar - prev.rchar) / 1024 / dt).toFixed(1) : "",
      io_write_kb_s: cur.wchar !== undefined ? ((cur.wchar - prev.wchar) / 1024 / dt).toFixed(1) : "",
      proc_cpu_pct: cur.cpu_ticks !== undefined ? ((100 * (cur.cpu_ticks - prev.cpu_ticks)) / CLK_TCK / dt).toFixed(1) : "",
    });
  }
  if (cur.cpu_s !== null) prev = cur;
  await new Promise((r) => setTimeout(r, Math.max(0, Number(values.interval) - (Date.now() - t))));
}

const OUT = safePath(values.out);
mkdirSync(dirname(OUT), { recursive: true });
const header = Object.keys(rows[0] ?? { sec: "" });
writeFileSync(OUT, [header.join(","), ...rows.map((r) => header.map((h) => r[h]).join(","))].join("\n") + "\n");
console.log(`${rows.length} семплів → ${OUT}`);
