// Взято з https://github.com/koldovsky/2026-quitcode-11-devops-operations-hw/blob/main/materials/ops-kit/src/lib/log.ts
// Структурований журнал: одна подія = один рядок JSON у stdout (далі — docker logs / будь-який збирач журналів). Поля — лише зі списку дозволених
// (allowlist), і кожне має вузький формат, тож вільний текст (повідомлення користувача, промпт, відповідь моделі,
// e-mail, заголовки, cookie) у журнал потрапити не може, навіть якщо його передали випадково.
// Куди: src/lib/log.ts у вашому репо. Завдання README: B (структурований журнал без тексту користувача).
// Секретів не потребує. Джерело: набір ops-kit WS11 (власна розробка курсу; без нових залежностей).
//
// Чому allowlist, а не «видаляти небезпечне»: список небезпечного ніколи не повний, а список потрібного — короткий.
// Тут навмисно НЕМАЄ типу поля «довільний текст». Нове поле = нове правило в схемі події (див. src/lib/ai/llm-log.ts).
// Файл не імпортує "server-only" і не читає process.env: його можна імпортувати з тестів Vitest і з коду WS10.
// Лаб. 1: до кожного рядка додаються traceId/spanId активного span OpenTelemetry — журнал → трейс у Jaeger.
import { SeverityNumber, logs } from "@opentelemetry/api-logs";
import { currentTraceIds } from "@/lib/observability/tracing";

/** Як перевіряється значення поля. Не підходить під правило — поле викидаємо мовчки. */
export type FieldRule =
  | "token" //   коротке ідентифікатор-подібне значення: літери, цифри, . _ : / - (модель, id запиту, код помилки)
  | "path" //    шлях маршруту: /, /requests/[id], /api/health — без ?query і #
  | "int" //     ціле число ≥ 0 (токени, мілісекунди); дробове округлюємо
  | "number" //  скінченне число ≥ 0 (вартість у USD)
  | "boolean"
  | readonly string[]; // перелік дозволених значень (enum)

export type LogSchema = Readonly<Record<string, FieldRule>>;
export type LogValue = string | number | boolean;
export type LogLevel = "info" | "warn" | "error";

const SEVERITY: Record<LogLevel, SeverityNumber> = { info: SeverityNumber.INFO, warn: SeverityNumber.WARN, error: SeverityNumber.ERROR };

/** Найдовше значення рядка в журналі: довше — обрізаємо (id, моделі й маршрути коротші). */
export const MAX_STRING = 120;

const TOKEN = /^[A-Za-z0-9._:/-]+$/;
const PATH = /^\/[A-Za-z0-9._~\-/[\]()@]*$/;
const EVENT = /^[a-z][a-z0-9_.]{0,59}$/;

const isNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Правило формату → перевірка. Окремі маленькі функції замість одного switch: так їх легше читати й тестувати. */
const RULES: Record<Exclude<FieldRule, readonly string[]>, (value: unknown) => LogValue | undefined> = {
  token: (value) => (typeof value === "string" && TOKEN.test(value) ? value.slice(0, MAX_STRING) : undefined),
  path: (value) => (typeof value === "string" && PATH.test(value) ? value.slice(0, MAX_STRING) : undefined),
  int: (value) => (isNonNegative(value) ? Math.round(value) : undefined),
  number: (value) => (isNonNegative(value) ? value : undefined),
  boolean: (value) => (typeof value === "boolean" ? value : undefined),
};

function clean(value: unknown, rule: FieldRule): LogValue | undefined {
  if (typeof rule === "string") return RULES[rule](value);
  // Перелік дозволених значень (enum).
  return typeof value === "string" && rule.includes(value) ? value : undefined;
}

/** Лишає тільки поля зі схеми, що пройшли перевірку формату. Невідомі й «криві» поля — викидає. */
export function pickAllowed(fields: Readonly<Record<string, unknown>>, schema: LogSchema): Record<string, LogValue> {
  const out: Record<string, LogValue> = {};
  for (const [key, rule] of Object.entries(schema)) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
    const value = clean(fields[key], rule);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Рядок JSON події: спершу event і ts (час UTC), далі дозволені поля. Перенесень рядка всередині немає. */
export function formatEvent(event: string, fields: Readonly<Record<string, unknown>>, schema: LogSchema): string {
  if (!EVENT.test(event)) throw new Error(`log: invalid event name`);
  return JSON.stringify({ event, ts: new Date().toISOString(), ...currentTraceIds(), ...pickAllowed(fields, schema) });
}

/**
 * Пише одну подію в журнал (stdout/stderr процесу).
 * Повертає записаний рядок — зручно для тестів.
 */
export function logEvent(
  event: string,
  fields: Readonly<Record<string, unknown>>,
  schema: LogSchema,
  level: LogLevel = "info",
): string {
  const line = formatEvent(event, fields, schema);
  console[level](line);
  // Лаб. 2: той самий рядок — у OpenTelemetry Logs (Azure Monitor → AppTraces). Без зареєстрованого провайдера
  // (локально, тести) виклик нічого не робить. Атрибути — лише вже відфільтровані поля зі схеми.
  logs.getLogger("property-workflows").emit({
    severityNumber: SEVERITY[level],
    severityText: level.toUpperCase(),
    body: line,
    attributes: { event, ...pickAllowed(fields, schema) },
  });
  return line;
}
