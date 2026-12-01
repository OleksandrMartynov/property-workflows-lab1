// Лаб. 2: події домену з серверних дій (src/lib/cloud/events.ts → azure.ts). after() з Next.js виконується одразу,
// SDK Service Bus — шпигун; код публікації — справжній.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendMessages = vi.fn();
const pending: Promise<unknown>[] = [];
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));
vi.mock("@azure/identity", () => ({ DefaultAzureCredential: class {} }));
vi.mock("@azure/storage-blob", () => ({ BlobServiceClient: class {} }));
vi.mock("@azure/service-bus", () => ({
  ServiceBusClient: class {
    createSender(entity: string) {
      return { sendMessages: (msg: unknown) => sendMessages(entity, msg) };
    }
  },
}));

const { emitDomainEvent } = await import("@/lib/cloud/events");
const flush = () => Promise.all(pending.splice(0));

beforeEach(() => {
  sendMessages.mockReset();
  sendMessages.mockResolvedValue(undefined);
  process.env.AZURE_STORAGE_BLOB_ENDPOINT = "https://pwtest.blob.core.windows.net";
  process.env.AZURE_SERVICEBUS_NAMESPACE = "pwtest.servicebus.windows.net";
});
afterEach(() => {
  delete process.env.AZURE_STORAGE_BLOB_ENDPOINT;
  delete process.env.AZURE_SERVICEBUS_NAMESPACE;
  vi.restoreAllMocks();
});

describe("emitDomainEvent", () => {
  it("публікує в topic domain-events: subject = тип (за ним фільтрують підписки), у тілі — лише id і коди", async () => {
    emitDomainEvent("run.completed", { runId: "r1" });
    await flush();
    expect(sendMessages).toHaveBeenCalledWith(
      "domain-events",
      expect.objectContaining({
        subject: "run.completed",
        applicationProperties: { type: "run.completed", source: "web" },
        body: expect.objectContaining({ type: "run.completed", source: "web", data: { runId: "r1" } }),
      }),
    );
  });

  it("Service Bus недоступний — дія не падає, у журналі event.publish_failed з кодом", async () => {
    sendMessages.mockRejectedValue(Object.assign(new Error("down"), { code: "ServiceCommunicationProblem" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    emitDomainEvent("task.completed", { runId: "r1", taskId: "t1" });
    await flush();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"event":"event.publish_failed"'));
    expect(warn.mock.calls[0][0]).toContain("ServiceCommunicationProblem");
  });

  it("локальний режим (без змінних Azure) — нічого не публікує", async () => {
    delete process.env.AZURE_SERVICEBUS_NAMESPACE;
    emitDomainEvent("run.launched", { runId: "r1" });
    await flush();
    expect(sendMessages).not.toHaveBeenCalled();
  });
});
