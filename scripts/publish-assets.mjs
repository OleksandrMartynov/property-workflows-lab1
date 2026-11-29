// Вивантаження статики Next.js (.next/static) в Azure Blob Storage (Лаб. 2, шаблон Static Content Hosting).
// Запускається з того самого Docker-образу, що й застосунок (`docker run --rm <образ> node scripts/publish-assets.mjs`),
// тож хеші файлів гарантовано збігаються з тими, на які посилається HTML. Доступ — Managed Identity VM (RBAC:
// Storage Blob Data Contributor), без ключів. Імена файлів містять хеш вмісту — кешуємо «назавжди» (immutable).
//   AZURE_STORAGE_BLOB_ENDPOINT=https://<акаунт>.blob.core.windows.net ASSETS_CONTAINER=assets node scripts/publish-assets.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient } from "@azure/storage-blob";

const endpoint = process.env.AZURE_STORAGE_BLOB_ENDPOINT;
const container = process.env.ASSETS_CONTAINER ?? "assets";
const root = join(process.cwd(), ".next", "static");
if (!endpoint) {
  console.error("AZURE_STORAGE_BLOB_ENDPOINT is required");
  process.exit(2);
}

const TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push(path);
  }
})(root);

const client = new BlobServiceClient(endpoint, new DefaultAzureCredential()).getContainerClient(container);
const started = Date.now();
let uploaded = 0;
let skipped = 0;
// Паралельно, але обмежено: 16 одночасних вивантажень.
const queue = [...files];
async function worker() {
  for (let file = queue.shift(); file; file = queue.shift()) {
    const name = `_next/static/${relative(root, file).split(sep).join("/")}`;
    const blob = client.getBlockBlobClient(name);
    // Файл з тим самим іменем (хеш) уже є — вміст той самий, не перезаписуємо.
    if (await blob.exists()) {
      skipped++;
      continue;
    }
    const body = readFileSync(file);
    await blob.uploadData(body, {
      blobHTTPHeaders: { blobContentType: TYPES[extname(file)] ?? "application/octet-stream", blobCacheControl: "public, max-age=31536000, immutable" },
    });
    uploaded++;
  }
}
await Promise.all(Array.from({ length: 16 }, worker));
console.log(JSON.stringify({ event: "assets.published", ts: new Date().toISOString(), container, files: files.length, uploaded, skipped, ms: Date.now() - started }));
