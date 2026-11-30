// Наскрізна перевірка асинхронного розбору документа в Azure (Лаб. 2) — запускається на VM у контейнері з образом
// застосунку (infra/e2e.sh). Робить те саме, що серверна дія requestDocumentDraft: чернетка від імені демо-менеджера
// (RLS і права — справжні) → текст у Blob → повідомлення в чергу Service Bus; далі чекає, поки Azure Function
// запише результат у чернетку. Доступ до Blob і Service Bus — Managed Identity VM, до бази — роль pw_app.
import { DefaultAzureCredential } from "@azure/identity";
import { ServiceBusClient } from "@azure/service-bus";
import { BlobServiceClient } from "@azure/storage-blob";
import pg from "pg";

const MANAGER_A = "a0000000-0000-0000-0000-000000000002";
const TEXT = process.env.E2E_TEXT ?? "Hello, the kitchen sink in flat 12 is leaking under the cabinet since morning. Please call 555-0101.";
const log = (event, fields = {}) => console.log(JSON.stringify({ event, ts: new Date().toISOString(), ...fields }));

const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete("sslmode");
const db = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: true } });
await db.connect();

/** SQL від імені менеджера A, як у застосунку: роль authenticated + auth.uid(). */
async function asManager(sql, params = []) {
  await db.query("begin");
  try {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [MANAGER_A]);
    const { rows } = await db.query(sql, params);
    await db.query("commit");
    return rows;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

const started = Date.now();
const [run] = await asManager("select id from public.runs where run_manager_id = $1 order by created_at desc limit 1", [MANAGER_A]);
const [{ id: draftId }] = await asManager("select public.request_document_draft($1) as id", [run.id]);
log("e2e.draft_created", { draftId, runId: run.id });

const credential = new DefaultAzureCredential();
const blobName = `${draftId}.txt`;
await new BlobServiceClient(process.env.AZURE_STORAGE_BLOB_ENDPOINT, credential)
  .getContainerClient("documents")
  .getBlockBlobClient(blobName)
  .upload(TEXT, Buffer.byteLength(TEXT));
const bus = new ServiceBusClient(process.env.AZURE_SERVICEBUS_NAMESPACE, credential);
const sender = bus.createSender("document-parse");
await sender.sendMessages({ messageId: draftId, contentType: "application/json", subject: "document.parse", body: { draftId, runId: run.id, blobName } });
await sender.close();
await bus.close();
log("e2e.enqueued", { ms: Date.now() - started });

for (let i = 0; i < 60; i++) {
  const [row] = await asManager("select status, model, draft from public.document_drafts where id = $1", [draftId]);
  if (row?.status !== "pending") {
    log("e2e.done", {
      status: row?.status,
      model: row?.model,
      category: row?.draft?.category ?? null,
      urgency: row?.draft?.urgency ?? null,
      phone: row?.draft?.phone ?? null,
      totalMs: Date.now() - started,
    });
    await db.end();
    process.exit(row?.status === "ready" ? 0 : 1);
  }
  await new Promise((r) => setTimeout(r, 1000));
}
log("e2e.timeout", { totalMs: Date.now() - started });
await db.end();
process.exit(1);
