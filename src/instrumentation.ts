// Next.js instrumentation: register() — старт OpenTelemetry (лише Node.js runtime), onRequestError — трекер помилок
// сервера. Лаб. 1: замість Telegram (Vercel) — структурований рядок JSON у stderr (з traceId) + лічильник Prometheus.
// Що НЕ пишемо ніколи: заголовки запиту (cookie сесії), тіло, ?query і error.message (може містити дані користувача).
// Зі стеку — лише рядки «at …», абсолютний шлях скорочено до .next/…, src/… чи node_modules/….
import type { Instrumentation } from "next";

const STACK_FRAMES = 5;

export async function register() {
  // OTel SDK — лише в Node.js runtime (у edge немає async_hooks) і лише коли задано, куди слати телеметрію:
  // Azure Monitor (Лаб. 2, Application Insights) або OTLP (Лаб. 1, Jaeger). Обидва одночасно не вмикаємо.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // У Docker-образі Azure Monitor уже стартував раніше (otel-preload.mjs) — вдруге не реєструємо.
  if (process.env.APPLICATIONINSIGHTS_CONNECTION_STRING) {
    if (!(globalThis as { __pwAzureMonitor?: boolean }).__pwAzureMonitor) await import("./instrumentation.azure");
  }
  else if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) await import("./instrumentation.node");
}

/** Лише рядки «at …» зі стеку, без заголовка «Назва: текст помилки» і без локальних абсолютних шляхів. */
export function stackFrames(error: unknown): string[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  const header = error.message ? `${error.name}: ${error.message}` : error.name;
  const body = error.stack.startsWith(header)
    ? error.stack.slice(header.length)
    : error.stack.split("\n").slice(header.split("\n").length).join("\n");
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at ") && /:\d+:\d+\)?$/.test(line))
    .map((line) => line.replace(/(?:[A-Za-z]:)?[\\/][^\s()]*?[\\/](\.next|src|node_modules)[\\/]/g, "$1/"))
    .slice(0, STACK_FRAMES)
    .map((line) => line.slice(0, 160));
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const name = error instanceof Error ? error.name : typeof error;
  const rawDigest = (error as { digest?: unknown } | null)?.digest;
  const digest = typeof rawDigest === "string" ? rawDigest.slice(0, 40) : undefined;
  // Динамічний імпорт: модулі спостереження не потрапляють у edge-бандл.
  const { currentTraceIds } = await import("@/lib/observability/tracing");
  const { metrics } = await import("@/lib/observability/metrics");
  metrics().businessEvents.inc({ event: "server_error", result: context.routeType });
  console.error(
    JSON.stringify({
      event: "server.error",
      ts: new Date().toISOString(),
      ...currentTraceIds(),
      // routePath — шаблон маршруту (/runs/[id]), без id і без ?query. request.path не беремо.
      route: context.routePath,
      method: request.method,
      routeType: context.routeType,
      error: name,
      digest,
      env: process.env.APP_ENV ?? "local",
      sha: (process.env.GIT_SHA ?? "local").slice(0, 7),
      stack: stackFrames(error),
    }),
  );
};
