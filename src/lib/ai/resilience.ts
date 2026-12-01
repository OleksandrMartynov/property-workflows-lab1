// Шаблони надійності для зовнішнього виклику (Лаб. 2: Retry і Circuit Breaker з Azure Architecture Center).
// Без залежностей і без process.env — модуль імпортують і Azure Functions (functions/), і тести Vitest.

export class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "RetryableError";
  }
}

export type RetryOptions = {
  attempts: number; // усього спроб, разом із першою
  baseDelayMs: number; // пауза перед другою спробою; далі — удвічі більша (експоненційна)
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number; // для «джитера» (±25%), щоб повтори багатьох екземплярів не збігались у часі
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Retry з експоненційною паузою й джитером. Повторює лише RetryableError (тимчасові збої: 5xx, тайм-аут, обрив);
 * будь-яку іншу помилку (неправильний запит, вичерпаний ліміт) віддає одразу — повтор її не виправить.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const sleep = opts.sleep ?? realSleep;
  const random = opts.random ?? Math.random;
  let lastError: unknown;
  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (!(error instanceof RetryableError) || attempt === opts.attempts) throw error;
      const exp = Math.min(opts.baseDelayMs * 2 ** (attempt - 1), opts.maxDelayMs ?? Number.POSITIVE_INFINITY);
      const jitter = exp * (0.75 + random() * 0.5);
      await sleep(Math.max(error.retryAfterMs ?? 0, Math.round(jitter)));
    }
  }
  throw lastError;
}

export type BreakerState = "closed" | "open" | "half_open";

export class CircuitOpenError extends Error {
  constructor() {
    super("circuit is open");
    this.name = "CircuitOpenError";
  }
}

/**
 * Circuit Breaker: після failureThreshold збоїв поспіль «розмикається» на openMs — виклики одразу отримують
 * CircuitOpenError, не чекаючи тайм-аутів недоступного сервісу (і не витрачаючи ліміт). Потім один пробний виклик
 * (half-open): успіх — замикається, збій — знову відкритий.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private probing = false;

  constructor(
    private readonly opts: { failureThreshold: number; openMs: number; now?: () => number },
  ) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  get state(): BreakerState {
    if (this.failures < this.opts.failureThreshold) return "closed";
    return this.now() - this.openedAt >= this.opts.openMs ? "half_open" : "open";
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === "open" || (state === "half_open" && this.probing)) throw new CircuitOpenError();
    if (state === "half_open") this.probing = true;
    try {
      const result = await fn();
      this.failures = 0;
      return result;
    } catch (error) {
      this.failures += 1;
      if (this.failures >= this.opts.failureThreshold) this.openedAt = this.now();
      throw error;
    } finally {
      this.probing = false;
    }
  }
}
