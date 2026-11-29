"use server";

// Зріз 4 «Parse a document and confirm the values» (solomchaak/property-workflows-spec#59, AC-DOCAI-01…16; ADR 0008):
// дві дії блоку на сторінці запуску, між ними — людина.
//   1. requestDocumentDraft — хто кличе (getClaims через requireViewer) і чи це менеджер запуску чи адміністратор
//      (check_run_document) ДО виклику моделі; модель лише ПРОПОНУЄ значення, дія повертає їх у форму й нічого не пише
//      (AC-DOCAI-01: «nothing is saved yet»).
//   2. saveRunDocument — людина переглянула, виправила й натиснула «Save values»: повторна перевірка форми кодом
//      (parseDocumentForm) і запис функцією бази save_run_document під сесією користувача (AC-DOCAI-04, 13).
// Будь-хто інший — «Not enough rights», без значень і без запису (AC-DOCAI-16). Вставлений текст і відповідь AI не
// зберігаються («Поза межами» PM).
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { ASSISTANT_UNAVAILABLE, DRAFT_PROMPT_VERSION, MAX_DOCUMENT_CHARS, STUB_MODEL_ID, proposeDraft, type DraftResult } from "@/lib/ai/draft";
import { logLlmCall } from "@/lib/ai/llm-log";
import { countEvent, metrics } from "@/lib/observability/metrics";
import { withSpan } from "@/lib/observability/tracing";
import { NEEDS_INFO_MESSAGE, REFUSED_MESSAGE } from "@/lib/ai/rules";
import type { Draft } from "@/lib/ai/schema";
import { MESSAGES, dbErrorCode } from "@/lib/runs/messages";
import { parseDocumentForm } from "@/lib/runs/run-document";
import { requireViewer } from "@/lib/db/viewer";
import { isUuid } from "@/lib/templates/current";
import { emitDomainEvent } from "@/lib/cloud/events";
import { cloudConfig, type CloudConfig } from "@/lib/cloud/config";
import { DraftSchema } from "@/lib/ai/schema";
import { logEvent } from "@/lib/log";

/**
 * draft — пропозиція на перевірку; unavailable — помічник недоступний, людина заповнює значення сама (AC-DOCAI-13);
 * error — відмова, порожній текст, немає права: жодного значення (AC-DOCAI-09, 11, 16).
 */
export type DocumentDraftState =
  | { status: "draft"; draft: Draft; notice: string | null }
  // Лаб. 2: документ поставлено в чергу на фоновий розбір (Azure Function); блок опитує pollDocumentDraft.
  | { status: "pending"; draftId: string }
  | { status: "unavailable"; message: string }
  | { status: "error"; message: string }
  | null;

export type SaveDocumentState = { status: "saved" } | { status: "error"; message: string } | null;

const failed = (message: string) => ({ status: "error" as const, message });

/** Права на документ запуску: менеджер запуску чи адміністратор; інакше — текст відмови (AC-DOCAI-16). */
async function checkAccess(runId: string) {
  const { db } = await requireViewer();
  if (!isUuid(runId)) return { db, denied: MESSAGES.RUN_NOT_FOUND };
  const { error } = await db.rpc("check_run_document", { p_run_id: runId });
  return { db, denied: error ? MESSAGES[dbErrorCode(error)] : null };
}

export async function requestDocumentDraft(_prev: DocumentDraftState, formData: FormData): Promise<DocumentDraftState> {
  // Авторизація ДО виклику моделі: інакше будь-хто витратив би денний ліміт безкоштовних моделей.
  const { db, denied } = await checkAccess(String(formData.get("run_id") ?? ""));
  if (denied) return failed(denied);

  const text = String(formData.get("text") ?? "");
  if (!text.trim()) return failed(MESSAGES.DOCUMENT_INPUT_REQUIRED);
  // Довший текст модель не побачила б цілком (wrapDocument обрізає) — кажемо про це, а не обрізаємо мовчки.
  if (text.length > MAX_DOCUMENT_CHARS) return failed(MESSAGES.DOCUMENT_TOO_LONG);

  // Денний ліміт на людину рахує база до виклику «моделі» (відгук викладача до WS10, пункт 2). Лаб. 1: модель —
  // локальна заглушка (src/lib/ai/draft.ts), але ліміт і журнал llm.call лишились, як у справжньої інтеграції.
  const { error: quotaError } = await db.rpc("consume_ai_quota");
  if (quotaError) {
    logDraftCall(null, 0, quotaError.message?.includes("DAILY_LIMIT") ? "user_daily_limit" : "quota_error");
    countEvent("document_parsed", "unavailable");
    return { status: "unavailable", message: ASSISTANT_UNAVAILABLE };
  }
  // Лаб. 2, хмарний режим: не чекаємо модель у запиті користувача — чернетка + текст у Blob + повідомлення в чергу
  // Service Bus; розбирає Azure Function. Піки завантажень вирівнює черга, а не веб-сервер (Queue-Based Load Leveling).
  const cloud = cloudConfig();
  if (cloud) return enqueueDraft(db, cloud, String(formData.get("run_id")), text);

  const started = performance.now();
  const result = await withSpan("ai.propose_draft", { "ai.model": STUB_MODEL_ID, "ai.input_chars": text.length }, () => proposeDraft({ text }));
  const latencyMs = performance.now() - started;
  logDraftCall(result, latencyMs);
  const state = result.ok ? result.draft.status : "unavailable";
  metrics().aiDuration.observe({ state }, latencyMs / 1000);
  countEvent("document_parsed", state);
  if (!result.ok) return { status: "unavailable", message: ASSISTANT_UNAVAILABLE };
  // AC-DOCAI-09: не заявка й не кошторис — жодних значень, лише повідомлення.
  if (result.draft.status === "refused") return failed(REFUSED_MESSAGE);
  return {
    status: "draft",
    draft: result.draft,
    notice: result.draft.status === "needs_info" ? NEEDS_INFO_MESSAGE : null,
  };
}

/**
 * WS11: один рядок llm.call на виклик моделі (src/lib/ai/llm-log.ts) — модель, затримка, токени, стан, fallback,
 * версія промпту, id запиту. Тексту документа, промпту й відповіді моделі в журналі немає: їх сюди не передаємо, а
 * схема журналу таких полів не має. Без ключа модель не викликалась — стан unavailable з кодом no_key.
 */
function logDraftCall(result: DraftResult | null, latencyMs: number, refusedBy?: "user_daily_limit" | "quota_error") {
  const answered = result?.ok ? result.modelId : STUB_MODEL_ID;
  logLlmCall({
    requestId: randomUUID(),
    route: "/runs/[id]",
    model: answered,
    fallbackUsed: false,
    state: result?.ok ? result.draft.status : "unavailable",
    latencyMs,
    inputTokens: result?.ok ? result.inputTokens : undefined,
    outputTokens: result?.ok ? result.outputTokens : undefined,
    promptVersion: DRAFT_PROMPT_VERSION,
    errorKind: result ? (result.ok ? undefined : result.reason) : (refusedBy ?? "no_key"),
  });
}

export async function saveRunDocument(_prev: SaveDocumentState, formData: FormData): Promise<SaveDocumentState> {
  const runId = String(formData.get("run_id") ?? "");
  const { db, denied } = await checkAccess(runId);
  if (denied) return failed(denied);

  // Клієнт може надіслати що завгодно: ті самі правила, що й для відповіді моделі, ще раз — тут.
  const parsed = parseDocumentForm(formData);
  if (!parsed.ok) return failed(MESSAGES[parsed.error]);
  const doc = parsed.value;

  const { error } = await db.rpc("save_run_document", {
    p_run_id: runId,
    p_kind: doc.kind,
    p_phone: doc.phone,
    p_description: doc.description,
    p_category: doc.category,
    p_urgency: doc.urgency,
    p_items: doc.items,
    p_total: doc.total,
  });
  countEvent("document_saved", error ? "error" : "ok");
  if (error) return failed(MESSAGES[dbErrorCode(error)]);
  emitDomainEvent("document.saved", { runId, kind: doc.kind });

  revalidatePath(`/runs/${runId}`);
  return { status: "saved" };
}

type ViewerDb = Awaited<ReturnType<typeof requireViewer>>["db"];
const QUEUE_FAILURE_SCHEMA = { stage: ["draft", "submit"], code: "token" } as const;

/** Хмарний режим: чернетка в базі (права ще раз перевіряє request_document_draft) → текст і повідомлення в Azure. */
async function enqueueDraft(db: ViewerDb, cloud: CloudConfig, runId: string, text: string): Promise<DocumentDraftState> {
  const { data: draftId, error } = await db.rpc("request_document_draft", { p_run_id: runId });
  if (error || !draftId) {
    logEvent("document.queue_failed", { stage: "draft", code: error?.code ?? "no_id" }, QUEUE_FAILURE_SCHEMA, "warn");
    return failed(MESSAGES[dbErrorCode(error)]);
  }
  try {
    const { submitDocumentForParsing } = await import("@/lib/cloud/azure");
    await withSpan("document.enqueue", { "document.chars": text.length }, () => submitDocumentForParsing(cloud, { draftId, runId }, text));
  } catch (err) {
    // Blob чи Service Bus недоступні — помічник недоступний (AC-DOCAI-13): людина заповнює значення сама.
    const code = (err as { code?: string; name?: string })?.code ?? (err as Error)?.name ?? "unknown";
    logEvent("document.queue_failed", { stage: "submit", code }, QUEUE_FAILURE_SCHEMA, "warn");
    countEvent("document_parsed", "unavailable");
    return { status: "unavailable", message: ASSISTANT_UNAVAILABLE };
  }
  countEvent("document_parsed", "queued");
  return { status: "pending", draftId };
}

/**
 * Лаб. 2: стан фонового розбору. Чернетку бачить лише той, хто її запросив (RLS document_drafts_select_own);
 * чужий чи неіснуючий id — однаково «не знайдено». Значення ще раз проходять схему Draft — довіряємо лише перевіреному.
 */
export async function pollDocumentDraft(draftId: string): Promise<DocumentDraftState> {
  const { db } = await requireViewer();
  if (!isUuid(draftId)) return failed(MESSAGES.DB_ERROR);
  const { data, error } = await db.from("document_drafts").select("status, draft").eq("id", draftId).maybeSingle();
  if (error) return failed(MESSAGES[dbErrorCode(error)]);
  if (!data) return failed(MESSAGES.DB_ERROR);
  if (data.status === "pending") return { status: "pending", draftId };
  if (data.status === "refused") return failed(REFUSED_MESSAGE);
  const parsed = data.status === "ready" ? DraftSchema.safeParse(data.draft) : null;
  if (!parsed?.success) return { status: "unavailable", message: ASSISTANT_UNAVAILABLE };
  return { status: "draft", draft: parsed.data, notice: parsed.data.status === "needs_info" ? NEEDS_INFO_MESSAGE : null };
}
