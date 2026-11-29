// Мінімальний приймач OTLP/HTTP (JSON) без Docker: приймає трейси на :4318/v1/traces і пише кожен span одним рядком
// JSON у reports/traces/spans.jsonl. Для перевірки трейсингу локально, коли Jaeger недоступний:
//   node scripts/otlp-capture.mjs &   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm start
//   node scripts/otlp-capture.mjs --print <traceId>   — дерево span-ів одного трейсу з тривалостями
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const out = join("reports", "traces", "spans.jsonl");
const attr = (list = []) => Object.fromEntries(list.map((a) => [a.key, Object.values(a.value ?? {})[0]]));

if (process.argv[2] === "--print") {
  const spans = readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const traceId = process.argv[3] ?? spans.at(-1).traceId;
  const mine = spans.filter((s) => s.traceId === traceId);
  const t0 = Math.min(...mine.map((s) => s.start));
  const children = (id) => mine.filter((s) => (s.parentSpanId || null) === id).sort((a, b) => a.start - b.start);
  const roots = mine.filter((s) => !mine.some((p) => p.spanId === s.parentSpanId));
  const walk = (s, depth) => {
    console.log(`${"  ".repeat(depth)}${s.name}  +${(s.start - t0).toFixed(1)}ms  ${s.durationMs.toFixed(2)}ms`);
    children(s.spanId).forEach((c) => walk(c, depth + 1));
  };
  roots.forEach((r) => walk(r, 0));
  process.exit(0);
}

mkdirSync(join("reports", "traces"), { recursive: true });
createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try {
      const data = JSON.parse(body || "{}");
      for (const rs of data.resourceSpans ?? []) {
        const service = attr(rs.resource?.attributes)["service.name"];
        for (const ss of rs.scopeSpans ?? []) {
          for (const s of ss.spans ?? []) {
            const start = Number(BigInt(s.startTimeUnixNano) / 1000n) / 1000;
            const end = Number(BigInt(s.endTimeUnixNano) / 1000n) / 1000;
            appendFileSync(out, JSON.stringify({ service, scope: ss.scope?.name, traceId: s.traceId, spanId: s.spanId, parentSpanId: s.parentSpanId || null, name: s.name, kind: s.kind, start, durationMs: end - start, status: s.status?.code ?? 0, attributes: attr(s.attributes) }) + "\n");
          }
        }
      }
    } catch {
      // protobuf чи інший формат — ігноруємо (цей приймач розуміє лише OTLP/JSON)
    }
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
}).listen(4318, () => console.log("OTLP/HTTP JSON capture on :4318 →", out));
