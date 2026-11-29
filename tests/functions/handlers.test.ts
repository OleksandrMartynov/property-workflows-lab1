// Лаб. 2: логіка Azure Functions без хмари — Blob, PostgreSQL, Service Bus і модель передано параметром deps.
import { describe, expect, it, vi } from "vitest";
import { processDocument } from "@/lib/ai/process-document";
import {
  auditPath,
  handleArchive,
  handleDocumentParse,
  handleMaintenance,
  handleNotification,
  parseEvent,
  parseMessage,
  type ParseDeps,
} from "../../functions/src/handlers";

const DRAFT = "22222222-2222-2222-2222-222222222222";
const RUN = "11111111-1111-1111-1111-111111111111";
const message = { draftId: DRAFT, runId: RUN, blobName: `${DRAFT}.txt` };

function deps(overrides: Partial<ParseDeps> = {}) {
  const blobs = new Map([[`${DRAFT}.txt`, "The kitchen sink is leaking, call 555-0101"]]);
  const log = vi.fn();
  const d = {
    readBlob: vi.fn(async (name: string) => blobs.get(name) ?? null),
    deleteBlob: vi.fn(async (name: string) => void blobs.delete(name)),
    completeDraft: vi.fn(async () => true),
    process: vi.fn((text: string) => processDocument(text)),
    publish: vi.fn(async () => {}),
    log,
    ...overrides,
  };
  return { d, blobs, log };
}

describe("parseMessage", () => {
  it("приймає лише id-шники UUID і ім'я blob, виведене з id чернетки", () => {
    expect(parseMessage(message)).toEqual(message);
    expect(parseMessage({ ...message, blobName: "../../secrets.txt" })).toBeNull();
    expect(parseMessage({ ...message, draftId: "x" })).toBeNull();
    expect(parseMessage(null)).toBeNull();
  });
});

describe("handleDocumentParse", () => {
  it("читає текст із Blob, пише пропозицію в чернетку, видаляє текст і публікує document.parsed", async () => {
    const { d, blobs, log } = deps();
    expect(await handleDocumentParse(message, d)).toBe("done");
    expect(d.completeDraft).toHaveBeenCalledWith(DRAFT, "ready", expect.objectContaining({ category: "plumbing", phone: "555-0101" }), "local/stub-parser");
    expect(blobs.has(`${DRAFT}.txt`)).toBe(false);
    expect(d.publish).toHaveBeenCalledWith(expect.objectContaining({ type: "document.parsed", source: "functions", data: { draftId: DRAFT, runId: RUN, status: "ready", source: "stub" } }));
    // У журналі — лише ідентифікатори, стан і числа; тексту документа немає.
    expect(JSON.stringify(log.mock.calls)).not.toContain("sink");
  });

  it("повторна доставка (чернетка вже не pending) — без повторної події", async () => {
    const { d } = deps({ completeDraft: vi.fn(async () => false) });
    expect(await handleDocumentParse(message, d)).toBe("duplicate");
    expect(d.publish).not.toHaveBeenCalled();
  });

  it("blob уже прибрано — чернетка unavailable, модель не кличемо", async () => {
    const { d, blobs } = deps();
    blobs.clear();
    await handleDocumentParse(message, d);
    expect(d.process).not.toHaveBeenCalled();
    expect(d.completeDraft).toHaveBeenCalledWith(DRAFT, "unavailable", null, "none");
  });

  it("база недоступна — виняток (Service Bus повторить доставку), текст лишається для повтору", async () => {
    const { d, blobs } = deps({ completeDraft: vi.fn(async () => Promise.reject(new Error("ECONNREFUSED"))) });
    await expect(handleDocumentParse(message, d)).rejects.toThrow("ECONNREFUSED");
    expect(blobs.has(`${DRAFT}.txt`)).toBe(true);
  });

  it("некоректне повідомлення — завершуємо без повтору", async () => {
    const { d } = deps();
    expect(await handleDocumentParse({ hello: "world" }, d)).toBe("invalid");
    expect(d.readBlob).not.toHaveBeenCalled();
  });
});

describe("підписники domain-events", () => {
  const event = { id: "e1", type: "run.completed", occurredAt: "2026-11-30T10:15:00Z", source: "web", data: { runId: RUN } };

  it("сповіщення лише для подій зі списку", () => {
    const log = vi.fn();
    expect(handleNotification(event, log)).toBe("sent");
    expect(log).toHaveBeenCalledWith("notification.sent", expect.objectContaining({ type: "run.completed", audience: "run_manager", runId: RUN }));
    expect(handleNotification({ ...event, type: "task.completed" }, log)).toBe("ignored");
    expect(handleNotification({ nope: true }, log)).toBe("invalid");
  });

  it("аудит — рядок JSON у файлі дня", async () => {
    const append = vi.fn(async () => {});
    expect(await handleArchive(event, append, vi.fn())).toBe("archived");
    expect(append).toHaveBeenCalledWith("2026/11/30.jsonl", expect.stringMatching(/^\{.*"run\.completed".*\}\n$/));
  });

  it("parseEvent відкидає подію без типу виду «область.дія»", () => {
    expect(parseEvent({ ...event, type: "DROP TABLE" })).toBeNull();
    expect(auditPath("not a date", new Date("2026-01-05T00:00:00Z"))).toBe("2026/01/05.jsonl");
  });
});

describe("handleMaintenance", () => {
  it("прибирає чернетки й публікує run.stale для застряглих запусків (не більше ліміту)", async () => {
    const publish = vi.fn(async () => {});
    const runs = Array.from({ length: 3 }, (_, i) => ({ run_id: `r${i}`, manager_id: "m", open_tasks: 2, idle_days: 9 }));
    const result = await handleMaintenance({ purgeDrafts: async () => 4, staleRuns: async () => runs, publish, log: vi.fn() }, { maxEvents: 2 });
    expect(result).toEqual({ purged: 4, stale: 2 });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: "run.stale", data: { runId: "r0", managerId: "m", openTasks: 2, idleDays: 9 } }));
  });
});
