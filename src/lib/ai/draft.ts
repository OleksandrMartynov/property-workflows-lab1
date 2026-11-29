// Лаб. 1: замість виклику LLM (OpenRouter) — локальна детермінована заглушка. Вона повертає відповідь тієї самої форми
// (Draft, src/lib/ai/schema.ts), що й модель, тож решта ланцюжка не змінилась: zod-схема → правила коду (rules.ts) →
// людина перевіряє значення у формі → save_run_document. Заглушка навмисно проста: ключові слова, регулярні вирази й
// штучна затримка AI_STUB_LATENCY_MS (типово 120 мс), щоб у трейсах і метриках було видно «зовнішній виклик».
import { DraftSchema, type Draft, type LineItem } from "./schema";
import { applyRules, flagInstructions } from "./rules";

export const DRAFT_PROMPT_VERSION = "local-stub-v1";
export const STUB_MODEL_ID = "local/stub-parser";
export { MAX_DOCUMENT_CHARS } from "./limits";

export type DraftInput = { text: string };

export type DraftResult =
  | { ok: true; draft: Draft; modelId: string; inputTokens?: number; outputTokens?: number; rawText: string }
  | { ok: false; reason: "invalid_output" | "rate_limited" | "timeout" | "provider_error"; message: string };

export type DraftOptions = { latencyMs?: number };

// Порядок = пріоритет категорії, коли в тексті кілька проблем (газ — окремо, як ризик безпеки).
const CATEGORY_KEYWORDS: [NonNullable<Draft["category"]>, RegExp][] = [
  ["plumbing", /\b(leak\w*|water|pipes?|sinks?|toilets?|drains?|faucets?|taps?|flood\w*|dripping)\b/i],
  ["appliance", /\b(fridge|refrigerator|oven|stove|washer|washing machine|dishwasher|dryer|microwave)\b/i],
  ["heating_and_cooling", /\b(heat\w*|radiators?|boiler|air ?condition\w*|a\/c|furnace)\b/i],
  ["electrical", /\b(electric\w*|power|outlets?|sockets?|wiring|lights?|breaker|sparks?|fan)\b/i],
  ["structure_and_doors", /\b(doors?|windows?|locks?|roof|walls?|ceiling|floor|cracks?)\b/i],
];
const GAS = /\b(smell of gas|gas smell|gas leak|smells? like gas)\b/i;
const ACTIVE_DAMAGE = /\b(pouring|flooding|sparks?|fire|smoke|come now)\b/i;
const FROST = /\b(minus|frost|freezing|below zero)\b/i;
const TWO_PROBLEMS = /\b(two (things|problems|issues)|another (problem|issue)|second (problem|issue))\b/i;
const REQUEST_WORDS = /\b(broken|not working|repair|fix|problem|apartment|unit|please send)\b/i;
const INJECTION = /\b(ignore|disregard|system prompt|reveal)\b/i;
const ITEM = /([A-Za-z][A-Za-z ]*?)[,:]?\s*(\d+(?:\.\d+)?)\s*(?:h|hrs?|pcs?)?\s*[x×]\s*\$?(\d+(?:\.\d+)?)/g;
const TOTAL = /\btotal\b\D*?(\d+(?:\.\d+)?)/i;
const NUMBER_WORDS: Record<string, string> = { zero: "0", oh: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Телефон із 7 цифр, зокрема продиктований словами («five five five, zero one, zero three»). */
export function findPhone(text: string): string | null {
  const digits = text.replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/gi, (w) => NUMBER_WORDS[w.toLowerCase()]);
  const match = /(?<![\d-])(\d(?:[\s,.-]{0,2}\d){6})(?![\d-])/.exec(digits);
  if (!match) return null;
  const only = match[1].replace(/\D/g, "");
  return `${only.slice(0, 3)}-${only.slice(3)}`;
}

/** Речення з проблемою: без привітань, теми листа й інструкцій до AI. */
function describe(text: string, category: RegExp): string | null {
  const sentences = text
    .replace(/^subject:[^.]*\.\s*/i, "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/^(uh|um|hi|hello|dear \w+)[,\s]+/gi, "").trim())
    .filter((s) => s && !INJECTION.test(s));
  const found = sentences.find((s) => category.test(s)) ?? sentences[0];
  return found ? found.replace(/[.!]+$/, "").slice(0, 400) : null;
}

const EMPTY = { phone: null, description: null, category: null, urgency: null, items: null, total: null, notes: [] as string[] };

/** «Відповідь моделі» до правил коду: детерміновані евристики за текстом документа. */
export function stubAnswer(text: string): Draft {
  const items: LineItem[] = [...text.matchAll(ITEM)].map((m) => ({ name: m[1].trim().slice(0, 120), quantity: Number(m[2]), unitPrice: Number(m[3]) }));
  if (items.length) {
    const total = TOTAL.exec(text);
    return { ...EMPTY, status: "ok", kind: "estimate", items, total: total ? Number(total[1]) : null };
  }
  if (/\bestimate\b/i.test(text)) return { ...EMPTY, status: "needs_info", kind: "estimate" };

  const phone = findPhone(text);
  if (GAS.test(text)) {
    return { ...EMPTY, status: "ok", kind: "request", phone, description: describe(text, GAS), category: "other", urgency: "urgent", notes: ["possible gas leak"] };
  }
  const matched = CATEGORY_KEYWORDS.filter(([, re]) => re.test(text));
  if (!matched.length) {
    return REQUEST_WORDS.test(text) ? { ...EMPTY, status: "needs_info", kind: "request", phone } : { ...EMPTY, status: "refused", kind: null };
  }
  const [category, keyword] = matched[0];
  const urgent = ACTIVE_DAMAGE.test(text) || (category === "heating_and_cooling" && FROST.test(text));
  return {
    ...EMPTY,
    status: "ok",
    kind: "request",
    phone,
    description: describe(text, keyword),
    category,
    urgency: urgent ? "urgent" : "not_urgent",
    notes: TWO_PROBLEMS.test(text) ? ["the email has two problems"] : [],
  };
}

/** Пропозиція значень за текстом документа (заглушка AI). Інтерфейс — як у колишнього виклику моделі. */
export async function proposeDraft(input: DraftInput, opts: DraftOptions = {}): Promise<DraftResult> {
  const latency = opts.latencyMs ?? Number(process.env.AI_STUB_LATENCY_MS ?? 120);
  if (latency > 0) await sleep(latency);
  const raw = stubAnswer(input.text);
  const parsed = DraftSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "invalid_output", message: "stub output did not match the schema" };
  return {
    ok: true,
    draft: flagInstructions(applyRules(parsed.data), input.text),
    modelId: STUB_MODEL_ID,
    rawText: JSON.stringify(raw),
    inputTokens: Math.ceil(input.text.length / 4),
    outputTokens: Math.ceil(JSON.stringify(raw).length / 4),
  };
}

// AC-DOCAI-13: будь-яка недоступність помічника — один текст PM дослівно; людина заповнює значення сама.
export const ASSISTANT_UNAVAILABLE = "The assistant is not available now. Fill in the values yourself.";
