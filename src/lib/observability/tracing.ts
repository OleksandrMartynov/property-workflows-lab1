// Трейсинг (OpenTelemetry API). Без зареєстрованого SDK (тести, `next dev` без OTEL_EXPORTER_OTLP_ENDPOINT) усі
// виклики — no-op, тож модуль безпечно імпортувати будь-де. SDK реєструє src/instrumentation.node.ts.
import { SpanStatusCode, trace, type Attributes } from "@opentelemetry/api";

export const TRACER_NAME = "property-workflows";
export const tracer = () => trace.getTracer(TRACER_NAME);

/** Виконати fn у дочірньому span; виняток позначає span помилкою й летить далі. */
export async function withSpan<T>(name: string, attributes: Attributes, fn: () => Promise<T>): Promise<T> {
  return tracer().startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn();
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** traceId/spanId активного span — для кореляції журналів із трейсами в Jaeger. */
export function currentTraceIds(): { traceId?: string; spanId?: string } {
  const ctx = trace.getActiveSpan()?.spanContext();
  if (!ctx || !trace.isSpanContextValid(ctx)) return {};
  return { traceId: ctx.traceId, spanId: ctx.spanId };
}
