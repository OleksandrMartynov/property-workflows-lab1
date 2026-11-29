// Реєстр метрик Prometheus — чистий ESM без TypeScript, бо його імпортують і custom server (server.mjs, до старту
// Next.js), і код застосунку (через metrics.ts). Один об'єкт на процес — на globalThis.
import { Counter, Histogram, Registry, collectDefaultMetrics } from "@prometheus-io/client";

function createMetrics() {
  const registry = new Registry();
  registry.setDefaultLabels({ app: "property-workflows" });
  // CPU, пам'ять (heap, RSS), event loop lag, GC, дескриптори, активні handles — база аналізу продуктивності.
  collectDefaultMetrics({ register: registry });

  return {
    registry,
    httpRequests: new Counter({
      name: "http_requests_total",
      help: "HTTP requests by method, route and status",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    httpDuration: new Histogram({
      name: "http_request_duration_seconds",
      help: "HTTP request latency",
      labelNames: ["method", "route", "status"],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [registry],
    }),
    httpStarted: new Counter({
      name: "http_requests_started_total",
      help: "HTTP requests started (in-flight = started - finished)",
      registers: [registry],
    }),
    dbDuration: new Histogram({
      name: "db_query_duration_seconds",
      help: "Local PGlite query latency by operation and table/function",
      labelNames: ["op", "target", "result"],
      buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1],
      registers: [registry],
    }),
    dbWait: new Histogram({
      name: "db_lock_wait_seconds",
      help: "Time a query waited for the single PGlite connection (queueing), before execution",
      buckets: [0.0001, 0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
      registers: [registry],
    }),
    businessEvents: new Counter({
      name: "app_business_events_total",
      help: "Domain events: run launched, task completed, template version saved, document parsed, login, server errors",
      labelNames: ["event", "result"],
      registers: [registry],
    }),
    aiDuration: new Histogram({
      name: "ai_stub_duration_seconds",
      help: "Latency of the local AI stub (document parsing)",
      labelNames: ["state"],
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2],
      registers: [registry],
    }),
  };
}

/** @returns {ReturnType<typeof createMetrics>} */
export function getMetrics() {
  const g = /** @type {any} */ (globalThis);
  g.__pwMetrics ??= createMetrics();
  return g.__pwMetrics;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Шлях запиту → мітка route з обмеженою кардинальністю: без ?query, id → [id], статика — однією міткою. */
export function routeLabel(url) {
  const path = (url ?? "/").split("?")[0].split("#")[0];
  if (path.startsWith("/_next/static/")) return "/_next/static";
  if (path.startsWith("/_next/image")) return "/_next/image";
  return path.replace(UUID, "[id]").replace(/\/\d+(?=\/|$)/g, "/[n]").slice(0, 80) || "/";
}
