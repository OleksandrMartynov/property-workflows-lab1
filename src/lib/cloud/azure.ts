// Інтеграція вебзастосунку з сервісами Azure (Лаб. 2):
//   • Blob Storage — тимчасова «скринька» тексту документа для фонового розбору (контейнер documents);
//   • Service Bus — черга document-parse (Queue-Based Load Leveling) і topic domain-events (Publisher/Subscriber).
// Доступ — через Managed Identity віртуальної машини (DefaultAzureCredential → IMDS): у коді й конфігурації немає ні
// ключів доступу, ні рядків підключення; права дає RBAC (Storage Blob Data Contributor, Azure Service Bus Data Sender).
// Модуль вантажиться динамічно й лише коли хмарна інтеграція ввімкнена (config.ts).
import "server-only";
import { randomUUID } from "node:crypto";
import { DefaultAzureCredential } from "@azure/identity";
import { ServiceBusClient, type ServiceBusSender } from "@azure/service-bus";
import { BlobServiceClient } from "@azure/storage-blob";
import { withSpan } from "@/lib/observability/tracing";

import type { CloudConfig } from "./config";

type Clients = { blob: BlobServiceClient; bus: ServiceBusClient; senders: Map<string, ServiceBusSender> };
type GlobalWithClients = typeof globalThis & { __pwAzure?: Clients };

/** Клієнти — один набір на процес (з'єднання AMQP до Service Bus довготривале, створювати його на запит дорого). */
function clients(config: CloudConfig): Clients {
  const g = globalThis as GlobalWithClients;
  if (!g.__pwAzure) {
    const credential = new DefaultAzureCredential();
    g.__pwAzure = {
      blob: new BlobServiceClient(config.blobEndpoint, credential),
      bus: new ServiceBusClient(config.serviceBusNamespace, credential, { retryOptions: { maxRetries: 3, timeoutInMs: 10_000 } }),
      senders: new Map(),
    };
  }
  return g.__pwAzure;
}

function sender(config: CloudConfig, entity: string): ServiceBusSender {
  const c = clients(config);
  let s = c.senders.get(entity);
  if (!s) {
    s = c.bus.createSender(entity);
    c.senders.set(entity, s);
  }
  return s;
}

export type DocumentParseMessage = { draftId: string; runId: string; blobName: string };

/**
 * Документ на фоновий розбір: текст — у Blob (повідомлення Service Bus обмежене 256 КБ і не місце для даних),
 * у чергу — лише посилання. messageId = id чернетки: дубль повідомлення Service Bus відкине (duplicate detection).
 */
export async function submitDocumentForParsing(config: CloudConfig, msg: Omit<DocumentParseMessage, "blobName">, text: string): Promise<void> {
  const blobName = `${msg.draftId}.txt`;
  await withSpan("blob.upload document", { "azure.container": config.documentsContainer }, async () => {
    const block = clients(config).blob.getContainerClient(config.documentsContainer).getBlockBlobClient(blobName);
    await block.upload(text, Buffer.byteLength(text), { blobHTTPHeaders: { blobContentType: "text/plain; charset=utf-8" } });
  });
  await withSpan("servicebus.send document-parse", { "messaging.destination": config.documentQueue }, async () => {
    const body: DocumentParseMessage = { ...msg, blobName };
    await sender(config, config.documentQueue).sendMessages({
      messageId: msg.draftId,
      contentType: "application/json",
      subject: "document.parse",
      body,
    });
  });
}

export type DomainEventType = "run.launched" | "task.completed" | "run.completed" | "template.version_saved" | "document.saved";

/**
 * Подія домену в topic domain-events: на неї незалежно реагують підписки (сповіщення, аудит) — вебзастосунок
 * про них не знає (слабке зв'язування). Тіло — лише ідентифікатори й коди, без персональних даних.
 */
export async function publishDomainEvent(config: CloudConfig, type: DomainEventType, data: Record<string, string | number | boolean | null>): Promise<void> {
  const id = randomUUID();
  await withSpan("servicebus.send domain-events", { "messaging.destination": config.eventsTopic, "event.type": type }, async () => {
    await sender(config, config.eventsTopic).sendMessages({
      messageId: id,
      contentType: "application/json",
      subject: type,
      applicationProperties: { type, source: "web" },
      body: { id, type, occurredAt: new Date().toISOString(), source: "web", data },
    });
  });
}
