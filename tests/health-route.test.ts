// GET /api/health (Лаб. 1): локальна база PGlite відповідає — 200 і db "ok"; база не відповідає — 503, db "down" і
// один рядок health.db_down у журналі. Справжній маршрут; заглушка — лише getDatabase.
import { afterEach, describe, expect, it, vi } from "vitest";

const probe = { fail: false };
vi.mock("@/lib/db/bootstrap", () => ({
  getDatabase: async () => ({
    query: async () => {
      if (probe.fail) throw new Error("database is closed");
      return { rows: [{ "?column?": 1 }] };
    },
  }),
}));

const { GET } = await import("@/app/api/health/route");

afterEach(() => {
  probe.fail = false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("GET /api/health", () => {
  it("база відповідає — 200, ok, коміт і середовище, без кешування", async () => {
    vi.stubEnv("GIT_SHA", "abc1234");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ ok: true, db: "ok", sha: "abc1234", env: "local" });
  });

  it("база не відповідає — 503, db down і рядок health.db_down без тексту помилки", async () => {
    probe.fail = true;
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(String(line)));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, db: "down" });
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0])).toMatchObject({ event: "health.db_down" });
    expect(errors[0]).not.toContain("database is closed");
  });
});
