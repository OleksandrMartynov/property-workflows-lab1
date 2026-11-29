// Azure Functions (Лаб. 2, модель програмування Node.js v4). Рантайм і справжні сервіси; логіка — у handlers.ts.
// Доступ до Blob і Service Bus — Managed Identity Function App (RBAC), без ключів; до PostgreSQL — логін-роль
// pw_worker (пароль — посилання на Key Vault в app settings), яка лише перемикається на document_worker.
//   Налаштування: AZURE_STORAGE_BLOB_ENDPOINT, AZURE_SERVICEBUS_NAMESPACE, DATABASE_URL, OPENROUTER_API_KEY,
//   OPENROUTER_MODELS (через кому, необов'язково), ServiceBusConnection__fullyQualifiedNamespace (для тригерів).
import { app, type InvocationContext } from "@azure/functions";
import { DefaultAzureCredential } from "@azure/identity";
import { ServiceBusClient } from "@azure/service-bus";
import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import { processDocument } from "@/lib/ai/process-document";
import { createPgDatabase, type PgDatabase } from "@/lib/db/driver";
import { handleArchive, handleDocumentParse, handleMaintenance, handleNotification, type DomainEvent, type Log } from "./handlers";

const env = (name: string, fallback?: string) => {
  const value = process.env[name]?.trim() || fallback;
  if (value === undefined) throw new Error(`app setting ${name} is not set`);
  return value;
};

// Клієнти — один набір на екземпляр (холодний старт один раз; далі з'єднання перевикористовуються між викликами).
const credential = new DefaultAzureCredential();
let blob: BlobServiceClient | undefined;
let bus: ServiceBusClient | undefined;
let db: PgDatabase | undefined;

const blobService = () => (blob ??= new BlobServiceClient(env("AZURE_STORAGE_BLOB_ENDPOINT"), credential));
const container = (name: string): ContainerClient => blobService().getContainerClient(name);
const serviceBus = () => (bus ??= new ServiceBusClient(env("AZURE_SERVICEBUS_NAMESPACE"), credential));
// Пул на екземпляр невеликий: Function масштабується екземплярами, а з'єднань у B1ms ≈50 на весь сервер.
const database = () => (db ??= createPgDatabase(env("DATABASE_URL"), { max: Number(process.env.PG_POOL_MAX ?? 2), applicationName: "pw-functions" }));

/** Рядок JSON у журнал Functions → Application Insights (traces). Лише ідентифікатори, коди й числа. */
const logger =
  (context: InvocationContext): Log =>
  (event, fields, level = "info") => {
    const line = JSON.stringify({ event, ts: new Date().toISOString(), invocationId: context.invocationId, ...fields });
    if (level === "error") context.error(line);
    else if (level === "warn") context.warn(line);
    else context.info(line);
  };

/** Подія в topic domain-events: subject = тип — за ним фільтрують підписки (як у вебзастосунку). */
async function publish(event: DomainEvent) {
  const sender = serviceBus().createSender(env("DOMAIN_EVENTS_TOPIC", "domain-events"));
  try {
    await sender.sendMessages({ messageId: event.id, subject: event.type, contentType: "application/json", applicationProperties: { type: event.type, source: event.source }, body: event });
  } finally {
    await sender.close();
  }
}

/** SQL від ролі document_worker (права — лише на функції обробника, див. міграцію 20261130100000). */
const asWorker = <R>(sql: string, params: unknown[]) =>
  database().transaction(async (tx) => {
    await tx.exec("set local role document_worker");
    return (await tx.query<R>(sql, params)).rows;
  });

const models = () =>
  process.env.OPENROUTER_MODELS?.split(",")
    .map((m) => m.trim())
    .filter(Boolean);

// ── Розбір документа: черга document-parse (Queue-Based Load Leveling) ─────────────────────────────────────────
app.serviceBusQueue("parseDocument", {
  connection: "ServiceBusConnection",
  queueName: "%DOCUMENT_PARSE_QUEUE%",
  handler: async (message, context) => {
    const documents = container(env("DOCUMENTS_CONTAINER", "documents"));
    const outcome = await handleDocumentParse(message, {
      readBlob: async (name) => {
        const b = documents.getBlockBlobClient(name);
        if (!(await b.exists())) return null;
        return (await b.downloadToBuffer()).toString("utf8");
      },
      deleteBlob: async (name) => {
        await documents.getBlockBlobClient(name).deleteIfExists();
      },
      completeDraft: async (draftId, status, draft, model) => {
        const rows = await asWorker<{ ok: boolean }>("select public.complete_document_draft($1, $2, $3, $4) as ok", [draftId, status, draft, model]);
        return rows[0]?.ok === true;
      },
      process: (text) => processDocument(text, { openRouter: { apiKey: process.env.OPENROUTER_API_KEY, models: models() } }),
      publish,
      log: logger(context),
    });
    context.info(JSON.stringify({ event: "document.parse_outcome", outcome, deliveryCount: context.triggerMetadata?.deliveryCount }));
  },
});

// ── Підписники topic domain-events (Publisher/Subscriber): кожна підписка отримує свою копію події ──────────────
app.serviceBusTopic("notifyOnDomainEvent", {
  connection: "ServiceBusConnection",
  topicName: "%DOMAIN_EVENTS_TOPIC%",
  subscriptionName: "notifications",
  handler: async (message, context) => {
    handleNotification(message, logger(context));
  },
});

app.serviceBusTopic("archiveDomainEvent", {
  connection: "ServiceBusConnection",
  topicName: "%DOMAIN_EVENTS_TOPIC%",
  subscriptionName: "audit",
  handler: async (message, context) => {
    const audit = container(env("AUDIT_CONTAINER", "audit"));
    await handleArchive(
      message,
      async (path, line) => {
        const appendBlob = audit.getAppendBlobClient(path);
        await appendBlob.createIfNotExists({ blobHTTPHeaders: { blobContentType: "application/x-ndjson" } });
        await appendBlob.appendBlock(line, Buffer.byteLength(line));
      },
      logger(context),
    );
  },
});

// ── Обслуговування: щогодини ──────────────────────────────────────────────────────────────────────────────────
app.timer("maintenance", {
  schedule: "0 0 * * * *",
  handler: async (_timer, context) => {
    await handleMaintenance({
      purgeDrafts: async () => (await asWorker<{ n: number }>("select public.purge_document_drafts() as n", []))[0]?.n ?? 0,
      staleRuns: (days) => asWorker("select * from public.stale_runs($1)", [days]),
      publish,
      log: logger(context),
    });
  },
});
