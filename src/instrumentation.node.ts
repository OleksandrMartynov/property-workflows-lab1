// OpenTelemetry SDK для Node.js runtime Next.js (завантажує src/instrumentation.ts → register()).
// Next.js сам створює span на кожен запит (BaseServer.handleRequest, рендер маршруту, Server Action); наші span-и
// (db.*, ai.*, auth.*) з src/lib/observability стають їхніми дочірніми. Експорт — OTLP/HTTP (Jaeger, Tempo, Collector):
//   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318  OTEL_SERVICE_NAME=property-workflows
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME ?? "property-workflows",
    [ATTR_SERVICE_VERSION]: process.env.GIT_SHA ?? "local",
    "deployment.environment.name": process.env.APP_ENV ?? "local",
  }),
  traceExporter: new OTLPTraceExporter(),
});

sdk.start();
console.log(JSON.stringify({ event: "otel.started", ts: new Date().toISOString(), endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT }));

process.once("SIGTERM", () => {
  // Помилка зупинки SDK не має значення: процес однаково завершується.
  sdk
    .shutdown()
    .catch(() => undefined)
    .finally(() => process.exit(0));
});
