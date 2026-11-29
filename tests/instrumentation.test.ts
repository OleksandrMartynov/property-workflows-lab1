// Трекер помилок сервера (src/instrumentation.ts, onRequestError, Лаб. 1): один рядок JSON server.error у stderr —
// маршрут-шаблон, метод, назва помилки, digest і рядки стеку «at …» — без тексту помилки, query, заголовків і cookie.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestError, stackFrames } from "@/instrumentation";
import { metrics } from "@/lib/observability/metrics";

const request = (path = "/runs/11111111-1111-1111-1111-111111111111?token=secret-query") => ({
  path,
  method: "GET",
  headers: { cookie: "pw_session=cookie-secret", authorization: "Bearer header-secret" },
});
const context = (routePath: string) => ({ routerKind: "App Router" as const, routePath, routeType: "route" as const, renderSource: undefined, revalidateReason: undefined, renderType: undefined });

function failure(message: string, digest?: string) {
  const error = Object.assign(new Error(message), digest ? { digest } : {});
  const windowsFrame = String.raw`at GET (C:\Users\someone\project\src\app\api\demo\route.ts:17:9)`;
  error.stack = [`Error: ${message}`, `    ${windowsFrame}`, "    at run (/home/someone/app/.next/server/app.js:1:2)", "not a frame line"].join("\n");
  return error;
}

const lines: string[] = [];
beforeEach(() => {
  lines.length = 0;
  vi.spyOn(console, "error").mockImplementation((line: string) => void lines.push(String(line)));
  vi.stubEnv("APP_ENV", "staging");
  vi.stubEnv("GIT_SHA", "5a3efc84c08567b1d0742ed26f22c34955fbb2fa");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("onRequestError → structured log", () => {
  it("пише маршрут-шаблон, метод, назву, digest, середовище, коміт і скорочені рядки стеку", async () => {
    await onRequestError(failure("boom for lena.private@example.test", "d-1"), request(), context("/runs/[id]"));
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ event: "server.error", route: "/runs/[id]", method: "GET", error: "Error", digest: "d-1", env: "staging", sha: "5a3efc8" });
    expect(entry.stack).toEqual([String.raw`at GET (src/app\api\demo\route.ts:17:9)`, "at run (.next/server/app.js:1:2)"]);
  });

  it("не пише тексту помилки, query, cookie, заголовків і шляху з ім'ям користувача ОС", async () => {
    await onRequestError(failure("boom for lena.private@example.test", "d-2"), request(), context("/runs/[id]"));
    const [line] = lines;
    for (const secret of ["lena.private", "secret-query", "cookie-secret", "header-secret", "someone", "11111111-1111"]) {
      expect(line).not.toContain(secret);
    }
  });

  it("рахує помилку в метриці app_business_events_total{event=server_error}", async () => {
    await onRequestError(failure("x"), request(), context("/runs/[id]"));
    const text = await metrics().registry.metrics();
    expect(text).toMatch(/app_business_events_total\{event="server_error",result="route",app="property-workflows"\} \d+/);
  });

  it("stackFrames: не Error — порожньо; багаторядковий текст помилки не потрапляє в рядки стеку", () => {
    expect(stackFrames("oops")).toEqual([]);
    const error = new Error("line one\n    at fake (/tmp/secret.ts:1:1)");
    error.stack = `Error: line one\n    at fake (/tmp/secret.ts:1:1)\n    at real (/srv/app/src/x.ts:2:3)`;
    expect(stackFrames(error)).toEqual(["at real (src/x.ts:2:3)"]);
  });
});
