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

const COUNT = Number(process.env.E2E_COUNT ?? 1);
const started = Date.now();
const [run] = await asManager("select id from public.runs where run_manager_id = $1 order by created_at desc limit 1", [MANAGER_A]);
const credential = new DefaultAzureCredential();
const container = new BlobServiceClient(process.env.AZURE_STORAGE_BLOB_ENDPOINT, credential).getContainerClient("documents");
const bus = new ServiceBusClient(process.env.AZURE_SERVICEBUS_NAMESPACE, credential);
const sender = bus.createSender("document-parse");

// COUNT документів одразу (сплеск): чернетки → тексти в Blob → повідомлення в чергу пачками.
const ids = [];
for (let i = 0; i < COUNT; i++) {
  const [{ id }] = await asManager("select public.request_document_draft($1) as id", [run.id]);
  ids.push(id);
}
await Promise.all(ids.map((id) => container.getBlockBlobClient(`${id}.txt`).upload(TEXT, Buffer.byteLength(TEXT))));
for (let i = 0; i < ids.length; i += 50) {
  await sender.sendMessages(ids.slice(i, i + 50).map((id) => ({ messageId: id, contentType: "application/json", subject: "document.parse", body: { draftId: id, runId: run.id, blobName: `${id}.txt` } })));
}
await sender.close();
await bus.close();
const enqueuedMs = Date.now() - started;
log("e2e.enqueued", { count: COUNT, ms: enqueuedMs });

const timeline = [];
for (let i = 0; i < 300; i++) {
  const [{ pending, ready }] = await asManager(
    "select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'ready')::int as ready from public.document_drafts where id = any($1::uuid[])",
    [ids],
  );
  timeline.push({ s: Math.round((Date.now() - started) / 1000), pending });
  if (pending === 0) {
    const processingMs = Date.now() - started - enqueuedMs;
    log("e2e.done", { count: COUNT, ready, enqueuedMs, processingMs, totalMs: Date.now() - started, docsPerSec: Math.round((COUNT / (processingMs / 1000)) * 10) / 10 });
    if (COUNT > 1) log("e2e.timeline", { points: timeline.filter((_, k) => k % 2 === 0).map((p) => `${p.s}s:${p.pending}`).join(" ") });
    await db.end();
    process.exit(ready === COUNT ? 0 : 1);
  }
  await new Promise((r) => setTimeout(r, 1000));
}
log("e2e.timeout", { totalMs: Date.now() - started });
await db.end();
process.exit(1);
