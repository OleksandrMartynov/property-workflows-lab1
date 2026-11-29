// Лаб. 2: хмарний режим розбору документа. requestDocumentDraft ставить документ у чергу (Blob + Service Bus) і
// повертає «pending»; pollDocumentDraft читає стан чернетки; settleDraft (блок на сторінці) опитує до результату.
// SDK Azure замінено шпигунами; код інтеграції (src/lib/cloud) — справжній.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ASSISTANT_UNAVAILABLE } from "@/lib/ai/draft";
import { REFUSED_MESSAGE } from "@/lib/ai/rules";
import { MESSAGES } from "@/lib/runs/messages";

const rpc = vi.fn();
const from = vi.fn();

vi.mock("@/lib/db/viewer", () => ({
  requireViewer: async () => ({ db: { rpc, from }, viewer: { id: "a", role: "manager", email: "manager.a@example.test" } }),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// Хмарний режим вмикають змінні оточення (src/lib/cloud/config.ts); SDK Azure — заглушки, наш код інтеграції — справжній.
process.env.AZURE_STORAGE_BLOB_ENDPOINT = "https://pwtest.blob.core.windows.net";
process.env.AZURE_SERVICEBUS_NAMESPACE = "pwtest.servicebus.windows.net";
const upload = vi.fn();
const sendMessages = vi.fn();
vi.mock("@azure/identity", () => ({ DefaultAzureCredential: class {} }));
vi.mock("@azure/storage-blob", () => ({
  BlobServiceClient: class {
    getContainerClient(container: string) {
      return { getBlockBlobClient: (name: string) => ({ upload: (...args: unknown[]) => upload(container, name, ...args) }) };
    }
  },
}));
vi.mock("@azure/service-bus", () => ({
  ServiceBusClient: class {
    createSender(entity: string) {
      return { sendMessages: (msg: unknown) => sendMessages(entity, msg) };
    }
  },
}));

const { requestDocumentDraft, pollDocumentDraft } = await import("@/app/(app)/runs/[id]/document-actions");
const { settleDraft } = await import("@/app/(app)/runs/[id]/_components/parse-document-block");

const RUN = "11111111-1111-1111-1111-111111111111";
const DRAFT = "22222222-2222-2222-2222-222222222222";
const form = (text: string) => {
  const fd = new FormData();
  fd.set("run_id", RUN);
  fd.set("text", text);
  return fd;
};

/** Ланцюжок from(...).select(...).eq(...).maybeSingle() → результат. */
const draftRow = (result: { data: unknown; error: unknown }) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) });

beforeEach(() => {
  rpc.mockReset();
  from.mockReset();
  upload.mockReset();
  sendMessages.mockReset();
  upload.mockResolvedValue({});
  sendMessages.mockResolvedValue(undefined);
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "check_run_document") return { data: true, error: null };
    if (fn === "consume_ai_quota") return { data: 1, error: null };
    if (fn === "request_document_draft") return { data: DRAFT, error: null };
    throw new Error(`unexpected rpc ${fn}`);
  });
});

describe("requestDocumentDraft у хмарі", () => {
  it("текст — у Blob, у чергу — лише посилання (messageId = id чернетки), модель у запиті не кличемо", async () => {
    const text = "The sink is leaking, call 555-0101";
    const result = await requestDocumentDraft(null, form(text));
    expect(result).toEqual({ status: "pending", draftId: DRAFT });
    expect(rpc.mock.calls.map(([fn]) => fn)).toEqual(["check_run_document", "consume_ai_quota", "request_document_draft"]);
    expect(upload).toHaveBeenCalledWith("documents", `${DRAFT}.txt`, text, Buffer.byteLength(text), expect.anything());
    expect(sendMessages).toHaveBeenCalledWith("document-parse", expect.objectContaining({ messageId: DRAFT, body: { draftId: DRAFT, runId: RUN, blobName: `${DRAFT}.txt` } }));
    expect(JSON.stringify(sendMessages.mock.calls[0][1])).not.toContain("leaking");
  });

  it("Blob чи Service Bus недоступні — помічник недоступний, людина заповнює сама", async () => {
    sendMessages.mockRejectedValue(Object.assign(new Error("ServiceUnavailable"), { code: "ServiceUnavailable" }));
    expect(await requestDocumentDraft(null, form("Heating is broken"))).toEqual({ status: "unavailable", message: ASSISTANT_UNAVAILABLE });
  });

  it("без прав на запуск — відмова до черги", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "check_run_document" ? { data: null, error: { message: "DOCUMENT_NOT_ALLOWED", code: "42501" } } : { data: null, error: null }));
    const result = await requestDocumentDraft(null, form("text"));
    expect(result?.status).toBe("error");
    expect(upload).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
  });
});

describe("pollDocumentDraft", () => {
  const ready = { status: "ok", kind: "request", phone: "555-0101", description: "Sink leaks", category: "plumbing", urgency: "not_urgent", items: null, total: null, notes: [] };

  it("pending → pending; ready → пропозиція; refused → текст відмови", async () => {
    from.mockReturnValueOnce(draftRow({ data: { status: "pending", draft: null }, error: null }));
    expect(await pollDocumentDraft(DRAFT)).toEqual({ status: "pending", draftId: DRAFT });

    from.mockReturnValueOnce(draftRow({ data: { status: "ready", draft: ready }, error: null }));
    expect(await pollDocumentDraft(DRAFT)).toMatchObject({ status: "draft", draft: { category: "plumbing" }, notice: null });

    from.mockReturnValueOnce(draftRow({ data: { status: "refused", draft: null }, error: null }));
    expect(await pollDocumentDraft(DRAFT)).toEqual({ status: "error", message: REFUSED_MESSAGE });
  });

  it("невалідна пропозиція в базі — недоступний, а не сирі значення", async () => {
    from.mockReturnValueOnce(draftRow({ data: { status: "ready", draft: { status: "nonsense" } }, error: null }));
    expect(await pollDocumentDraft(DRAFT)).toEqual({ status: "unavailable", message: ASSISTANT_UNAVAILABLE });
  });

  it("чужа чи неіснуюча чернетка (RLS не віддала рядок) і некоректний id — загальна помилка", async () => {
    from.mockReturnValueOnce(draftRow({ data: null, error: null }));
    expect(await pollDocumentDraft(DRAFT)).toEqual({ status: "error", message: MESSAGES.DB_ERROR });
    expect(await pollDocumentDraft("not-a-uuid")).toEqual({ status: "error", message: MESSAGES.DB_ERROR });
  });
});

describe("settleDraft (блок на сторінці)", () => {
  const instant = { intervalMs: 0, wait: async () => {} };

  it("опитує, доки чернетка pending, і повертає результат", async () => {
    const poll = vi
      .fn()
      .mockResolvedValueOnce({ status: "pending", draftId: DRAFT })
      .mockResolvedValueOnce({ status: "unavailable", message: ASSISTANT_UNAVAILABLE });
    const result = await settleDraft({ status: "pending", draftId: DRAFT }, poll, () => true, instant);
    expect(result).toEqual({ status: "unavailable", message: ASSISTANT_UNAVAILABLE });
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("не дочекались за timeoutMs — помічник недоступний", async () => {
    const poll = vi.fn().mockResolvedValue({ status: "pending", draftId: DRAFT });
    const result = await settleDraft({ status: "pending", draftId: DRAFT }, poll, () => true, { ...instant, timeoutMs: 0 });
    expect(result).toEqual({ status: "unavailable", message: ASSISTANT_UNAVAILABLE });
  });

  it("блок очистили під час очікування — опитування зупиняється без результату", async () => {
    const poll = vi.fn();
    expect(await settleDraft({ status: "pending", draftId: DRAFT }, poll, () => false, instant)).toBeUndefined();
    expect(poll).not.toHaveBeenCalled();
  });

  it("синхронна відповідь (локальний режим) — без опитування", async () => {
    const poll = vi.fn();
    const done = { status: "error" as const, message: "x" };
    expect(await settleDraft(done, poll, () => true, instant)).toBe(done);
    expect(poll).not.toHaveBeenCalled();
  });
});
