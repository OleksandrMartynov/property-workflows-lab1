// Розбір документа «від тексту до стану чернетки» (Лаб. 2): спільний для Azure Function (фоновий розбір із черги)
// і для локального режиму без хмари. Модель — OpenRouter за Circuit Breaker; якщо ключа немає, ліміт вичерпано чи
// ланцюг розімкнено — детермінована заглушка (graceful degradation): людина все одно отримує пропозицію, яку
// перевіряє перед збереженням. Без process.env: налаштування передає викликач.
import { proposeDraft, STUB_MODEL_ID, type DraftResult } from "./draft";
import { proposeDraftWithOpenRouter, type OpenRouterOptions } from "./openrouter";
import { CircuitBreaker, CircuitOpenError } from "./resilience";
import type { Draft } from "./schema";

export type DraftStatus = "ready" | "refused" | "unavailable";
/** Причина, з якої модель не дала відповідь (для журналу llm.call); null — відповіла. */
export type ModelError = Extract<DraftResult, { ok: false }>["reason"] | "circuit_open" | null;

export type ProcessedDocument = {
  status: DraftStatus;
  draft: Draft | null;
  model: string;
  /** Хто відповів: модель, заглушка після збою моделі, чи лише заглушка (ключа немає). */
  source: "model" | "fallback" | "stub";
  modelError: ModelError;
  inputTokens?: number;
  outputTokens?: number;
};

export type ProcessOptions = {
  openRouter?: Omit<OpenRouterOptions, "apiKey"> & { apiKey?: string };
  /** Чи підставляти заглушку, коли модель недоступна (типово так). */
  fallbackToStub?: boolean;
  breaker?: CircuitBreaker;
};

// Один розмикач на екземпляр (процес Function): 3 збої поспіль → 60 с без викликів моделі.
const defaultBreaker = new CircuitBreaker({ failureThreshold: 3, openMs: 60_000 });

const statusOf = (result: Extract<DraftResult, { ok: true }>): DraftStatus => (result.draft.status === "refused" ? "refused" : "ready");

export async function processDocument(text: string, opts: ProcessOptions = {}): Promise<ProcessedDocument> {
  const apiKey = opts.openRouter?.apiKey?.trim();
  let modelError: ModelError = null;

  if (apiKey) {
    const breaker = opts.breaker ?? defaultBreaker;
    try {
      const result = await breaker.run(async () => {
        const r = await proposeDraftWithOpenRouter(text, { ...opts.openRouter, apiKey });
        // Збій постачальника (не «модель відмовила», а «моделі немає») — рахується розмикачем як збій.
        if (!r.ok && r.reason !== "invalid_output") throw Object.assign(new Error(r.reason), { result: r });
        return r;
      });
      if (result.ok) {
        return {
          status: statusOf(result),
          draft: result.draft,
          model: result.modelId,
          source: "model",
          modelError: null,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
        };
      }
      modelError = result.reason;
    } catch (error) {
      const failed = (error as { result?: Extract<DraftResult, { ok: false }> }).result;
      modelError = error instanceof CircuitOpenError ? "circuit_open" : (failed?.reason ?? "provider_error");
    }
    if (opts.fallbackToStub === false) return { status: "unavailable", draft: null, model: "openrouter", source: "model", modelError };
  }

  const stub = await proposeDraft({ text }, { latencyMs: 0 });
  if (!stub.ok) return { status: "unavailable", draft: null, model: STUB_MODEL_ID, source: apiKey ? "fallback" : "stub", modelError };
  return { status: statusOf(stub), draft: stub.draft, model: STUB_MODEL_ID, source: apiKey ? "fallback" : "stub", modelError };
}
