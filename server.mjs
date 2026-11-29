// Custom server Next.js (Лаб. 1): той самий застосунок, але кожен HTTP-запит проходить через нас — тут рахуємо
// метрики Prometheus (кількість, затримка, статус за маршрутом) і віддаємо GET /metrics. Також зручна точка входу для
// профайлерів: `node --cpu-prof server.mjs`, `node --inspect server.mjs` (Chrome DevTools).
//   npm run build && npm start   → http://localhost:3000, метрики — http://localhost:3000/metrics
import { createServer } from "node:http";
import next from "next";
import { getMetrics, routeLabel } from "./src/lib/observability/registry.mjs";

process.env.NODE_ENV ??= "production";
const dev = process.env.NEXT_DEV === "1";
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOSTNAME ?? "0.0.0.0";
const metricsToken = process.env.METRICS_TOKEN?.trim();

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
const m = getMetrics();

await app.prepare();

const server = createServer(async (req, res) => {
  if (req.url === "/metrics") {
    if (metricsToken && req.headers.authorization !== `Bearer ${metricsToken}`) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "content-type": m.registry.contentType });
    res.end(await m.registry.metrics());
    return;
  }

  const started = process.hrtime.bigint();
  m.httpStarted.inc();
  res.once("finish", () => {
    const labels = { method: req.method ?? "GET", route: routeLabel(req.url), status: String(res.statusCode) };
    m.httpRequests.inc(labels);
    m.httpDuration.observe(labels, Number(process.hrtime.bigint() - started) / 1e9);
  });
  await handle(req, res);
});

server.listen(port, hostname, () => {
  console.log(JSON.stringify({ event: "server.started", ts: new Date().toISOString(), port, dev, pid: process.pid }));
});

// Коректне завершення: --cpu-prof і clinic записують профіль лише при нормальному виході процесу.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
