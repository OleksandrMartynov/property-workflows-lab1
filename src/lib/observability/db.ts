// Спостереження за запитами до локальної бази: span OpenTelemetry + гістограма Prometheus на кожен запит.
import { metrics } from "./metrics";
import { withSpan } from "./tracing";

type WithError = { error: unknown };

export async function observeDbQuery<T extends WithError>(op: string, target: string, fn: () => Promise<T>): Promise<T> {
  const started = performance.now();
  let result: "ok" | "error" = "error";
  try {
    const value = await withSpan(`db.${op} ${target}`, { "db.system": "postgresql", "db.operation": op, "db.collection.name": target }, fn);
    result = value.error ? "error" : "ok";
    return value;
  } finally {
    metrics().dbDuration.observe({ op, target, result }, (performance.now() - started) / 1000);
  }
}
