// Розбір документа моделлю через OpenRouter (Лаб. 2; повернуто з початкового проєкту, де виклик ішов з Vercel).
// Тепер його виконує Azure Function (functions/src/parse-document.ts) з черги Service Bus, а не запит користувача.
// Без SDK: OpenRouter має OpenAI-сумісний REST API, достатньо fetch. Модуль не читає process.env — ключ і моделі
// передає викликач (Function бере ключ із Key Vault через app setting), тож його можна тестувати з фейковим fetch.
import { DRAFT_INSTRUCTIONS, wrapDocument } from "./prompts/draft";
import { RetryableError, withRetry } from "./resilience";
import { applyRules, flagInstructions } from "./rules";
import { DraftSchema } from "./schema";
import type { DraftResult } from "./draft";

// Безкоштовні моделі (OpenRouter, листопад 2026). Порядок = пріоритет; OpenRouter сам переходить до наступної при
// помилці чи простої постачальника. Лише ID із `:free`: платна модель у списку fallback оплачується за її ціною.
export const DEFAULT_MODELS = ["google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free", "nvidia/nemotron-3.5-super-vl:free"];

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export type OpenRouterOptions = {
  apiKey: string;
  models?: string[];
  timeoutMs?: number;
  attempts?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

type ChatResponse = {
  model?: string;
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { code?: number | string; message?: string };
};

/** Перший JSON-об'єкт у відповіді моделі (деякі моделі загортають його в ```json … ``` чи додають текст). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in model output");
  return JSON.parse(body.slice(start, end + 1));
}

/** Один HTTP-виклик: тимчасові збої (5xx, тайм-аут, обрив мережі) — RetryableError, решта — звичайна помилка. */
async function callOnce(text: string, opts: OpenRouterOptions): Promise<ChatResponse> {
  const doFetch = opts.fetch ?? fetch;
  const models = opts.models?.length ? opts.models : DEFAULT_MODELS;
  let response: Response;
  try {
    response = await doFetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.apiKey}`,
        "content-type": "application/json",
        "x-title": "Property Workflows document parsing",
      },
      body: JSON.stringify({
        model: models[0],
        models,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: DRAFT_INSTRUCTIONS },
          { role: "user", content: wrapDocument(text) },
        ],
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
  } catch (error) {
    // Тайм-аут чи обрив з'єднання — тимчасово.
    throw new RetryableError(error instanceof Error ? error.name : "network_error");
  }
  if (response.status >= 500) throw new RetryableError(`http_${response.status}`);
  const body = (await response.json().catch(() => ({}))) as ChatResponse;
  // 429: на безкоштовному тарифі повтор лише витрачає той самий ліміт — не повторюємо.
  if (response.status === 429 || body.error?.code === 429 || body.error?.code === "429") throw new Error("rate_limited");
  if (!response.ok || body.error) throw new Error(`http_${response.status}`);
  return body;
}

/** Пропозиція значень за текстом документа від моделі; результат того ж типу, що й у заглушки (draft.ts). */
export async function proposeDraftWithOpenRouter(text: string, opts: OpenRouterOptions): Promise<DraftResult> {
  let body: ChatResponse;
  try {
    body = await withRetry(() => callOnce(text, opts), { attempts: opts.attempts ?? 3, baseDelayMs: 500, maxDelayMs: 4_000, sleep: opts.sleep });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "rate_limited") return { ok: false, reason: "rate_limited", message: "free-model limit reached, try later" };
    if (message === "TimeoutError" || message === "AbortError") return { ok: false, reason: "timeout", message: "model did not answer in time" };
    return { ok: false, reason: "provider_error", message };
  }
  const content = body.choices?.[0]?.message?.content ?? "";
  let parsed;
  try {
    parsed = DraftSchema.safeParse(extractJson(content));
  } catch {
    return { ok: false, reason: "invalid_output", message: "model output is not JSON" };
  }
  if (!parsed.success) return { ok: false, reason: "invalid_output", message: "model output did not match the schema" };
  // Правила, які можна перевірити кодом (телефон, сума кошторису, порожні значення відмови), — тут, а не лише в промпті.
  return {
    ok: true,
    draft: flagInstructions(applyRules(parsed.data), text),
    modelId: body.model ?? (opts.models?.[0] ?? DEFAULT_MODELS[0]),
    rawText: content,
    inputTokens: body.usage?.prompt_tokens,
    outputTokens: body.usage?.completion_tokens,
  };
}
