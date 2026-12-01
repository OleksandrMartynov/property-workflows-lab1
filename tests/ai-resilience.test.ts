// Лаб. 2: шаблони надійності зовнішнього виклику (Retry, Circuit Breaker), клієнт OpenRouter із фейковим fetch
// і graceful degradation (заглушка, коли моделі немає).
import { describe, expect, it, vi } from "vitest";
import { extractJson, proposeDraftWithOpenRouter } from "@/lib/ai/openrouter";
import { processDocument } from "@/lib/ai/process-document";
import { CircuitBreaker, CircuitOpenError, RetryableError, withRetry } from "@/lib/ai/resilience";

const noSleep = async () => {};

describe("withRetry", () => {
  it("повторює тимчасові збої з експоненційною паузою і повертає успіх", async () => {
    const delays: number[] = [];
    const fn = vi.fn().mockRejectedValueOnce(new RetryableError("http_503")).mockRejectedValueOnce(new RetryableError("http_502")).mockResolvedValue("ok");
    const result = await withRetry(fn, { attempts: 3, baseDelayMs: 100, sleep: async (ms) => void delays.push(ms), random: () => 0.5 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([100, 200]);
  });

  it("не повторює помилку, яку повтор не виправить", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("rate_limited"));
    await expect(withRetry(fn, { attempts: 3, baseDelayMs: 1, sleep: noSleep })).rejects.toThrow("rate_limited");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("після останньої спроби віддає останню помилку", async () => {
    const fn = vi.fn().mockRejectedValue(new RetryableError("http_500"));
    await expect(withRetry(fn, { attempts: 2, baseDelayMs: 1, sleep: noSleep })).rejects.toThrow("http_500");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe("CircuitBreaker", () => {
  it("розмикається після порогу збоїв і не викликає сервіс, поки відкритий", async () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 2, openMs: 1_000, now: () => now });
    const failing = vi.fn().mockRejectedValue(new Error("down"));
    await expect(breaker.run(failing)).rejects.toThrow("down");
    await expect(breaker.run(failing)).rejects.toThrow("down");
    expect(breaker.state).toBe("open");
    await expect(breaker.run(failing)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(failing).toHaveBeenCalledTimes(2);

    now = 1_000; // минув openMs — один пробний виклик
    expect(breaker.state).toBe("half_open");
    await expect(breaker.run(async () => "back")).resolves.toBe("back");
    expect(breaker.state).toBe("closed");
  });

  it("невдалий пробний виклик знову розмикає ланцюг", async () => {
    let now = 0;
    const breaker = new CircuitBreaker({ failureThreshold: 1, openMs: 500, now: () => now });
    await expect(breaker.run(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    now = 600;
    await expect(breaker.run(async () => Promise.reject(new Error("still down")))).rejects.toThrow("still down");
    expect(breaker.state).toBe("open");
  });
});

const answer = (content: string, init: { status?: number; model?: string } = {}) =>
  new Response(JSON.stringify({ model: init.model ?? "google/gemma-4-31b-it:free", choices: [{ message: { content } }], usage: { prompt_tokens: 50, completion_tokens: 20 } }), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json" },
  });

const REQUEST_JSON = JSON.stringify({
  status: "ok",
  kind: "request",
  phone: "555-0101",
  description: "The kitchen sink is leaking under the cabinet.",
  category: "plumbing",
  urgency: "not_urgent",
  items: null,
  total: null,
  notes: [],
});

describe("proposeDraftWithOpenRouter", () => {
  it("бере JSON навіть у блоці ```json``` і проганяє його через схему й правила", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer("Here you go:\n```json\n" + REQUEST_JSON + "\n```"));
    const result = await proposeDraftWithOpenRouter("My sink leaks, call 555 0101", { apiKey: "k", fetch: fetchMock, sleep: noSleep });
    expect(result).toMatchObject({ ok: true, draft: { category: "plumbing", phone: "555-0101" }, inputTokens: 50 });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[1].content).toContain("<document>");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe("Bearer k");
  });

  it("повторює 5xx і не повторює 429", async () => {
    const flaky = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 503 })).mockResolvedValue(answer(REQUEST_JSON));
    expect((await proposeDraftWithOpenRouter("sink", { apiKey: "k", fetch: flaky, sleep: noSleep })).ok).toBe(true);
    expect(flaky).toHaveBeenCalledTimes(2);

    const limited = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 }));
    const result = await proposeDraftWithOpenRouter("sink", { apiKey: "k", fetch: limited, sleep: noSleep });
    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it("відповідь не за схемою — invalid_output", async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer('{"status":"maybe"}'));
    expect(await proposeDraftWithOpenRouter("x", { apiKey: "k", fetch: fetchMock, sleep: noSleep })).toMatchObject({ ok: false, reason: "invalid_output" });
  });

  it("extractJson без об'єкта — помилка", () => {
    expect(() => extractJson("no json here")).toThrow("no JSON object in model output");
  });
});

describe("processDocument", () => {
  it("без ключа — заглушка (source: stub)", async () => {
    const result = await processDocument("The kitchen sink is leaking, call 555-0101");
    expect(result).toMatchObject({ status: "ready", source: "stub", modelError: null });
    expect(result.draft?.category).toBe("plumbing");
  });

  it("модель недоступна — заглушка з причиною в modelError, далі розмикач не кличе модель", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, openMs: 60_000 });
    const down = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
    const first = await processDocument("Heating is broken", { openRouter: { apiKey: "k", fetch: down, attempts: 1 }, breaker });
    expect(first).toMatchObject({ source: "fallback", modelError: "provider_error", status: "ready" });
    const second = await processDocument("Heating is broken", { openRouter: { apiKey: "k", fetch: down, attempts: 1 }, breaker });
    expect(second.modelError).toBe("circuit_open");
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("модель відмовила (не документ) — refused без значень у формі", async () => {
    const refused = JSON.stringify({ status: "refused", kind: null, phone: null, description: null, category: null, urgency: null, items: null, total: null, notes: [] });
    const result = await processDocument("Pizza menu", { openRouter: { apiKey: "k", fetch: vi.fn().mockResolvedValue(answer(refused)) }, breaker: new CircuitBreaker({ failureThreshold: 3, openMs: 1 }) });
    expect(result).toMatchObject({ status: "refused", source: "model" });
  });

  it("fallbackToStub: false — unavailable, якщо моделі немає", async () => {
    const down = vi.fn().mockResolvedValue(new Response("{}", { status: 500 }));
    const result = await processDocument("Sink", { openRouter: { apiKey: "k", fetch: down, attempts: 1 }, fallbackToStub: false, breaker: new CircuitBreaker({ failureThreshold: 5, openMs: 1 }) });
    expect(result).toMatchObject({ status: "unavailable", draft: null });
  });
});
