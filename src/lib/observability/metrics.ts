// Метрики Prometheus для коду застосунку. Сам реєстр — у registry.mjs (спільний із custom server, server.mjs).
import { getMetrics } from "./registry.mjs";

export const metrics = getMetrics;

export type BusinessEvent = "run_launched" | "task_completed" | "template_version_saved" | "document_parsed" | "document_saved" | "login";

export function countEvent(event: BusinessEvent, result: string = "ok") {
  getMetrics().businessEvents.inc({ event, result });
}
