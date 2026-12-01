// Логіка Azure Functions (Лаб. 2) — окремо від рантайму Azure: усі зовнішні виклики (Blob, PostgreSQL, Service Bus,
// модель) приходять параметром deps. Так обробники тестуються без хмари (tests/functions/*), а index.ts лише
// під'єднує справжні сервіси через Managed Identity.
import { randomUUID } from "node:crypto";
import type { ProcessedDocument } from "@/lib/ai/process-document";
import type { Draft } from "@/lib/ai/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DomainEvent = {
  id: string;
  type: string;
  occurredAt: string;
  source: "web" | "functions";
  data: Record<string, string | number | boolean | null>;
};

export type Log = (event: string, fields: Record<string, string | number | boolean | null | undefined>, level?: "info" | "warn" | "error") => void;

export const newEvent = (type: string, data: DomainEvent["data"]): DomainEvent => ({
  id: randomUUID(),
  type,
  occurredAt: new Date().toISOString(),
  source: "functions",
  data,
});

// ── 1. Розбір документа (черга document-parse) ────────────────────────────────────────────────────────────────

export type DocumentParseMessage = { draftId: string; runId: string; blobName: string };

export type ParseDeps = {
  readBlob: (name: string) => Promise<string | null>;
  deleteBlob: (name: string) => Promise<void>;
  completeDraft: (draftId: string, status: ProcessedDocument["status"], draft: Draft | null, model: string) => Promise<boolean>;
  process: (text: string) => Promise<ProcessedDocument>;
  publish: (event: DomainEvent) => Promise<void>;
  log: Log;
  now?: () => number;
};

/** Повідомлення з черги — лише такої форми; ім'я blob завжди виводиться з id чернетки (не довіряємо полю як шляху). */
export function parseMessage(body: unknown): DocumentParseMessage | null {
  const m = body as Partial<DocumentParseMessage> | null;
  if (!m || typeof m.draftId !== "string" || typeof m.runId !== "string" || !UUID.test(m.draftId) || !UUID.test(m.runId)) return null;
  if (m.blobName !== `${m.draftId}.txt`) return null;
  return { draftId: m.draftId, runId: m.runId, blobName: m.blobName };
}

/**
 * Обробка одного повідомлення. Помилка інфраструктури (база, Blob) — виняток: Service Bus поверне повідомлення
 * в чергу й повторить (до maxDeliveryCount, далі — dead-letter). Некоректне повідомлення повтор не виправить —
 * журнал і завершення без винятку. Повторна доставка вже обробленого — ідемпотентна (complete_document_draft
 * оновлює лише pending).
 */
export async function handleDocumentParse(body: unknown, deps: ParseDeps): Promise<"done" | "duplicate" | "invalid"> {
  const now = deps.now ?? Date.now;
  const msg = parseMessage(body);
  if (!msg) {
    deps.log("document.parse_invalid_message", {}, "warn");
    return "invalid";
  }
  const started = now();
  const text = await deps.readBlob(msg.blobName);
  // Blob уже прибрано (повторна доставка після успіху чи прибирання lifecycle) — розбирати нічого.
  const result: ProcessedDocument = text === null ? { status: "unavailable", draft: null, model: "none", source: "stub", modelError: null } : await deps.process(text);
  const updated = await deps.completeDraft(msg.draftId, result.status, result.draft, result.model);
  // Текст документа не зберігаємо довше, ніж потрібно для розбору (вимога PM: вставлений текст не зберігається).
  if (text !== null) await deps.deleteBlob(msg.blobName);

  deps.log("llm.call", {
    draftId: msg.draftId,
    state: result.status,
    model: result.model,
    source: result.source,
    errorKind: result.modelError ?? undefined,
    latencyMs: now() - started,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    duplicate: !updated,
  });
  if (!updated) return "duplicate";
  await deps.publish(newEvent("document.parsed", { draftId: msg.draftId, runId: msg.runId, status: result.status, source: result.source }));
  return "done";
}

// ── 2. Підписники topic domain-events ─────────────────────────────────────────────────────────────────────────

/** Подія з topic — лише відомої форми; інакше null (журнал і завершення). */
export function parseEvent(body: unknown): DomainEvent | null {
  const e = body as Partial<DomainEvent> | null;
  if (!e || typeof e.id !== "string" || typeof e.type !== "string" || !/^[a-z]+\.[a-z_]+$/.test(e.type) || typeof e.data !== "object" || e.data === null) return null;
  return { id: e.id, type: e.type, occurredAt: String(e.occurredAt ?? ""), source: e.source === "web" ? "web" : "functions", data: e.data };
}

/** Кому й про що повідомити (поки що — канал «журнал»; справжній — Azure Communication Services, див. звіт). */
const NOTIFICATIONS: Record<string, { audience: "assignees" | "run_manager"; template: string }> = {
  "run.launched": { audience: "assignees", template: "new_tasks_assigned" },
  "run.completed": { audience: "run_manager", template: "run_completed" },
  "run.stale": { audience: "run_manager", template: "run_needs_attention" },
};

export function handleNotification(body: unknown, log: Log): "sent" | "ignored" | "invalid" {
  const event = parseEvent(body);
  if (!event) {
    log("notification.invalid_event", {}, "warn");
    return "invalid";
  }
  const rule = NOTIFICATIONS[event.type];
  if (!rule) return "ignored";
  log("notification.sent", { type: event.type, eventId: event.id, runId: String(event.data.runId ?? ""), audience: rule.audience, template: rule.template, channel: "log" });
  return "sent";
}

/** Аудит: одна подія = один рядок JSON у файлі дня (append blob audit/РРРР/ММ/ДД.jsonl). */
export function auditPath(occurredAt: string, fallback = new Date()): string {
  const d = Number.isNaN(Date.parse(occurredAt)) ? fallback : new Date(occurredAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}.jsonl`;
}

export async function handleArchive(body: unknown, append: (path: string, line: string) => Promise<void>, log: Log): Promise<"archived" | "invalid"> {
  const event = parseEvent(body);
  if (!event) {
    log("audit.invalid_event", {}, "warn");
    return "invalid";
  }
  await append(auditPath(event.occurredAt), `${JSON.stringify(event)}\n`);
  return "archived";
}

// ── 3. Таймер обслуговування ──────────────────────────────────────────────────────────────────────────────────

export type MaintenanceDeps = {
  purgeDrafts: () => Promise<number>;
  staleRuns: (days: number) => Promise<{ run_id: string; manager_id: string; open_tasks: number; idle_days: number }[]>;
  publish: (event: DomainEvent) => Promise<void>;
  log: Log;
};

/** Раз на годину: прибрати старі чернетки й нагадати про «застряглі» запуски (не більше maxEvents подій за раз). */
export async function handleMaintenance(deps: MaintenanceDeps, opts: { staleDays?: number; maxEvents?: number } = {}) {
  const purged = await deps.purgeDrafts();
  const stale = (await deps.staleRuns(opts.staleDays ?? 7)).slice(0, opts.maxEvents ?? 50);
  for (const run of stale) {
    await deps.publish(newEvent("run.stale", { runId: run.run_id, managerId: run.manager_id, openTasks: run.open_tasks, idleDays: run.idle_days }));
  }
  deps.log("maintenance.done", { purgedDrafts: purged, staleRuns: stale.length });
  return { purged, stale: stale.length };
}
