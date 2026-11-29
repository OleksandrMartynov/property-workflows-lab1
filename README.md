# Property Workflows — Лабораторна робота №1

**Аналіз та інтеграція інструментів для аналізу коду** (дисципліна «Аналіз продуктивності та оптимізація ПЗ»).

Застосунок — Property Workflows: внутрішній інструмент агенції з управління нерухомістю. Шаблони процесів
(секції із задачами) і версії шаблонів, запуски для конкретного випадку, виконавці задач, ролі admin / manager / vendor,
розбір документа (лист мешканця чи кошторис) на значення для запуску.

Для лаби проєкт спрощено до кодової суті:

| Було | Стало |
|---|---|
| Supabase (хмарний Postgres, Auth, PostgREST) | **PGlite**: Postgres у WASM всередині процесу, файл у `.data/pglite`. Ті самі SQL-міграції з RLS і функціями (`db/migrations`) |
| Supabase Auth | Локальний вхід: `auth.users` з паролями scrypt + підписаний HMAC cookie сесії (`src/lib/db/session.ts`) |
| supabase-js | Невеликий клієнт у стилі supabase-js (`src/lib/db/client.ts`): `from().select().eq()…`, `rpc()`, RLS через `set local role` + `auth.uid()` |
| OpenRouter / LLM | Детермінована заглушка AI (`src/lib/ai/draft.ts`) з тією ж схемою відповіді. Проходить 10 golden cases PM |
| Vercel, Telegram-алерти, smoke-cron | Custom server Node.js, Docker, Prometheus, Grafana, Jaeger |

## Запуск

```bash
npm ci
npm run dev                      # http://localhost:3000 (розробка)
# або продакшн-режим із метриками:
npm run build && npm start       # http://localhost:3000, метрики — http://localhost:3000/metrics
```

Демо-користувачі (`db/demo-users.json`), пароль для всіх — `demo1234`:
`admin@example.test`, `manager.a@example.test`, `manager.b@example.test`, `vendor.v@example.test` та інші.

Стек спостереження в Docker:

```bash
docker compose up -d --build
# app http://localhost:3000 · Grafana http://localhost:3001 · Prometheus http://localhost:9090 · Jaeger http://localhost:16686
SESSION_SECRET=compose-local-secret-change-me npm run load -- --url http://localhost:3000
```

## Що зроблено за завданням

| № | Завдання | Де |
|---|---|---|
| 1 | Наявний проєкт | Property Workflows (Next.js 16 + React 19 + Postgres) |
| 2 | Аналіз продуктивності: CPU, I/O, memory | `scripts/perf-run.sh`, `scripts/sample-metrics.mjs` (`/metrics` + `/proc/<pid>`), `scripts/load-test.mjs` (autocannon). Результати й графіки — `docs/perf/`. Soak-тест на витоки пам'яті зі знімками купи — `scripts/soak-test.sh`, `scripts/heap-diff.mjs`. Клієнтська частина — `scripts/lighthouse.sh` (Lighthouse, Desktop/Mobile), `scripts/bundle-report.mjs` (розміри чанків) |
| 3 | Логування й трейсинг | Структурований JSON-журнал з allowlist полів і `traceId` (`src/lib/log.ts`). OpenTelemetry SDK → OTLP → Jaeger (`src/instrumentation*.ts`). Span-и `db.*`, `ai.*`, `auth.*` (`src/lib/observability`) |
| 4 | Профілювання | `npm run profile:cpu` / `profile:heap` (`node --cpu-prof` / `--heap-prof`), `npm run profile:summary` (самочас за шарами й функціями), `profile:inspect` (Chrome DevTools). clinic.js Doctor і Flame (Node.js 22) — знімки й звіти в `docs/perf/clinic/` |
| 5 | Аналіз коду | SonarCloud: `sonar-project.properties`, крок у `.github/workflows/ci.yml` (+ покриття lcov) |
| 6 | `.editorconfig` | `.editorconfig` |
| 7 | Trivy | `trivy.yaml`, `.trivyignore`; у CI — fs (залежності, секрети, конфігурації) та образ Docker, SARIF → Code scanning |
| 8 | Метрики | `@prometheus-io/client` (колишній prom-client): HTTP, БД, черга PGlite, бізнес-події, процес (CPU, RSS, heap, event loop, GC). `observability/` — Prometheus, правила алертів, дашборд Grafana |
| 9 | CI | `.github/workflows/ci.yml`: збірка, lint, typecheck, тести з покриттям, smoke та навантаження, SonarCloud, Trivy. `observability.yml`: compose-стек під навантаженням → знімки Grafana/Jaeger |
| 10 | C4-діаграми | `docs/architecture/property-workflows-c4.drawio` (draw.io: C4 L1 контекст, C4 L2 контейнери з точками збору M/T/L, CI) і PNG; генератор — `scripts/c4-diagrams.py` |
| 11 | Звіт | `docs/report/lab1-report.docx` (генератор — `docs/report/source`: `npm i --no-save docx@9.5.1 && node docs/report/source/build-report.mjs . docs/report/source/report-data.json docs/report/lab1-report.docx`). Знімки Grafana/Jaeger/Prometheus — `docs/observability/` |

## Спостережуваність

| Сигнал | Назва | Мітки |
|---|---|---|
| Метрика | `http_requests_total`, `http_request_duration_seconds` | method, route (id → `[id]`), status |
| Метрика | `db_query_duration_seconds` | op (select/insert/update/rpc), target (таблиця/функція), result |
| Метрика | `db_lock_wait_seconds` | час у черзі до єдиного з'єднання PGlite |
| Метрика | `app_business_events_total` | event: run_launched, task_completed, template_version_saved, document_parsed, document_saved, login, server_error |
| Метрика | `ai_stub_duration_seconds` | state |
| Метрика | `process_*`, `nodejs_*` | CPU, RSS, heap, external (WASM), event loop lag, GC |
| Трейс | Next.js (`GET /runs`, `render route`), `db.select runs`, `db.rpc launch_run`, `ai.propose_draft`, `auth.authenticate` | `db.lock_wait_ms`, `db.operation`… |
| Журнал | `run.launched`, `llm.call`, `auth.login_failed`, `server.error`, `health.db_down` | лише поля з allowlist + `traceId`/`spanId` |

Без Docker трейси можна побачити так: `npm run otlp:capture` (приймач OTLP/JSON → `reports/traces/spans.jsonl`) і
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm start`. Дерево одного трейсу:
`node scripts/otlp-capture.mjs --print <traceId>`.

## Ключовий результат аналізу продуктивності

1000 запусків у базі, 10 паралельних з'єднань, менеджер (RLS обмежує видимі запуски):

| Сторінка | До: rps / p50 | Після: rps / p50 |
|---|---|---|
| `/` | 1.9 / 4016 мс | 36.7 / 266 мс |
| `/runs` | 1.9 / 3690 мс | 34.5 / 278 мс |
| `/runs/[id]` | 14.8 / 604 мс | 60.2 / 161 мс |
| `/templates` | 15.7 / 610 мс | 86.9 / 111 мс |

Причина: RLS-політики `runs` і `run_tasks` викликали `private.can_see_run(id)` на **кожен рядок**: EXPLAIN показував
`Seq Scan … Filter: can_see_run(id)`, 146 мс на запит. PGlite виконує SQL у головному потоці Node.js, тож це блокувало
event loop (p99 lag до 1.1 с) і всі інші запити стояли в черзі до бази (59% часу БД — очікування).
Виправлення — міграція `20261129120000_rls_set_based_run_visibility.sql`: видимість рахується один раз на запит
(`id in (select private.visible_run_ids())`, hashed SubPlan), плюс індекс `runs (created_at desc, id)`. Семантику
прав підтверджують ті самі тести бази (519 тестів зелені).

## Тести

```bash
npm test               # Vitest: юніт-тести, тести сторінок і дій, тести SQL/RLS на PGlite
npm run test:coverage  # + coverage/lcov.info для SonarCloud
npm run lint && npm run typecheck
```
