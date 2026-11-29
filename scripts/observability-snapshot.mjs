// Знімки стеку спостереження після навантаження (використовує .github/workflows/observability.yml):
// дашборд Grafana, список і деталі трейсу в Jaeger, графік у Prometheus + зведення ключових метрик (Prometheus API).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const out = join("reports", "observability");
mkdirSync(out, { recursive: true });
const PROM = process.env.PROM_URL ?? "http://localhost:9090";
const GRAFANA = process.env.GRAFANA_URL ?? "http://localhost:3001";
const JAEGER = process.env.JAEGER_URL ?? "http://localhost:16686";

async function promQuery(expr) {
  const res = await fetch(`${PROM}/api/v1/query?query=${encodeURIComponent(expr)}`);
  const body = await res.json();
  return body.data?.result?.map((r) => ({ labels: r.metric, value: Number(r.value[1]) })) ?? [];
}

const NS = 'route!="/_next/static"';
const queries = {
  rps_by_route: `sum by (route) (rate(http_requests_total{${NS}}[2m]))`,
  p95_by_route_s: `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{${NS}}[2m])))`,
  p99_all_s: `histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket{${NS}}[2m])))`,
  error_ratio: `sum(rate(http_requests_total{status=~"5.."}[5m])) / clamp_min(sum(rate(http_requests_total[5m])), 1e-9)`,
  cpu_cores_max: `max_over_time(rate(process_cpu_seconds_total[30s])[5m:10s])`,
  rss_bytes_max: `max_over_time(process_resident_memory_bytes[5m])`,
  heap_used_bytes_max: `max_over_time(nodejs_heap_size_used_bytes[5m])`,
  eventloop_p99_max_s: `max_over_time(nodejs_eventloop_lag_p99_seconds[5m])`,
  db_p95_by_target_s: `histogram_quantile(0.95, sum by (le, op, target) (rate(db_query_duration_seconds_bucket[5m])))`,
  gc_seconds_per_s: `sum(rate(nodejs_gc_duration_seconds_sum[5m]))`,
};
const summary = {};
for (const [k, q] of Object.entries(queries)) summary[k] = await promQuery(q);
writeFileSync(join(out, "prometheus-summary.json"), JSON.stringify(summary, null, 2));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });

/** Один знімок: помилка однієї сторінки (тайм-аут, немає даних) не валить решту. Grafana тримає відкриті з'єднання,
 * тому чекаємо "load", потрібний елемент і паузу, а не "networkidle". */
async function snap(name, url, { wait = 5000, selector, viewport = { width: 1600, height: 1000 } } = {}) {
  try {
    await page.setViewportSize(viewport);
    await page.goto(url, { waitUntil: "load", timeout: 45_000 });
    if (selector) {
      await page.waitForSelector(selector, { timeout: 30_000 }).catch(() => console.warn(`snapshot ${name}: no ${selector}`));
    }
    await page.waitForTimeout(wait);
    await page.screenshot({ path: join(out, name) });
    console.log(`snapshot ${name}`);
  } catch (error) {
    console.warn(`snapshot ${name} failed: ${error.message.split("\n")[0]}`);
  }
}

// Grafana 11 рендерить панелі ліниво у внутрішньому скрол-контейнері, тому fullPage дає порожній кадр:
// беремо високий viewport, у який вміщується весь дашборд, і чекаємо, доки з'являться панелі.
await snap("grafana-dashboard.png", `${GRAFANA}/d/property-workflows/property-workflows?orgId=1&from=now-10m&to=now&kiosk`, {
  wait: 12_000,
  selector: ".react-grid-item",
  viewport: { width: 1600, height: 2400 },
});
await snap("jaeger-search.png", `${JAEGER}/search?service=property-workflows&operation=GET%20%2Fruns&limit=20&lookback=1h`, { wait: 4000 });

// Деталі трейсу: ID беремо з API Jaeger і відкриваємо /trace/<id> напряму (посилання на сторінці пошуку веде й на Compare).
try {
  const res = await fetch(`${JAEGER}/api/traces?service=property-workflows&operation=${encodeURIComponent("GET /runs")}&limit=20&lookback=1h`);
  const traces = (await res.json()).data ?? [];
  const richest = traces.sort((a, b) => b.spans.length - a.spans.length)[0];
  if (richest) {
    await snap("jaeger-trace-runs.png", `${JAEGER}/trace/${richest.traceID}`, { wait: 4000, viewport: { width: 1600, height: 1400 } });
  } else {
    console.warn("snapshot jaeger-trace-runs.png: no traces for GET /runs");
  }
} catch (error) {
  console.warn(`snapshot jaeger-trace-runs.png failed: ${error.message}`);
}
await snap("prometheus-p95.png", `${PROM}/query?g0.expr=${encodeURIComponent(queries.p95_by_route_s)}&g0.tab=graph&g0.range_input=15m`, { wait: 4000 });

await browser.close();
console.log(JSON.stringify(summary, null, 2).slice(0, 4000));
