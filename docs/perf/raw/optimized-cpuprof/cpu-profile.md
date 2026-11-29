Профіль: reports/perf/optimized-cpuprof/CPU.20261129.130331.6272.0.001.cpuprofile
Тривалість: 57252.6 мс, семплів: 50014

| Шар | Самочас, мс | % |
|---|---:|---:|
| PGlite (Postgres WASM) | 27915.6 | 48.8 |
| idle | 11014.7 | 19.2 |
| Next.js / React | 8063.0 | 14.1 |
| Node.js core | 3392.4 | 5.9 |
| GC | 2521.7 | 4.4 |
| V8/native | 2457.1 | 4.3 |
| застосунок (зібраний код) | 1663.0 | 2.9 |
| інші пакети | 216.8 | 0.4 |
| застосунок | 7.5 | 0.0 |

| # | Функція (файл:рядок) | Самочас, мс | % |
|---:|---|---:|---:|
| 1 | `(idle) :0` | 11014.7 | 19.2 |
| 2 | `hn @electric-sql/pglite/dist/chunk-2BOC2OMW.js:1` | 4793.6 | 8.4 |
| 3 | `(garbage collector) :0` | 2521.7 | 4.4 |
| 4 | `wasm-function[2965] wasm://wasm/0267bb86:1` | 1132.7 | 2.0 |
| 5 | `wasm-function[10502] wasm://wasm/0267bb86:1` | 919.8 | 1.6 |
| 6 | `ez next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:15` | 657.6 | 1.1 |
| 7 | `runMicrotasks :0` | 646.1 | 1.1 |
| 8 | `e next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:15` | 593.9 | 1.0 |
| 9 | `eZ next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:15` | 548.2 | 1.0 |
| 10 | `ex next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:2` | 514.5 | 0.9 |
| 11 | `bytes @electric-sql/pglite/dist/chunk-2BOC2OMW.js:1` | 474.5 | 0.8 |
| 12 | `wasm-function[663] wasm://wasm/0267bb86:1` | 465.8 | 0.8 |
| 13 | `wasm-to-js wasm://wasm/0267bb86:1` | 425.1 | 0.7 |
| 14 | `wasm-function[3104] wasm://wasm/0267bb86:1` | 421.6 | 0.7 |
| 15 | `L next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:2` | 398.0 | 0.7 |
| 16 | `fstat :0` | 389.4 | 0.7 |
| 17 | `parse @electric-sql/pglite/dist/chunk-2BOC2OMW.js:1` | 366.8 | 0.6 |
| 18 | `V next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:11` | 355.5 | 0.6 |
| 19 | `wasm-function[13295] wasm://wasm/0267bb86:1` | 342.9 | 0.6 |
| 20 | `wasm-function[2261] wasm://wasm/0267bb86:1` | 340.4 | 0.6 |
| 21 | `(anonymous) @electric-sql/pglite/dist/chunk-JDT7TZ73.js:8` | 312.6 | 0.5 |
| 22 | `wasm-function[718] wasm://wasm/0267bb86:1` | 310.6 | 0.5 |
| 23 | `wasm-function[13475] wasm://wasm/0267bb86:1` | 292.1 | 0.5 |
| 24 | `e next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:2` | 283.1 | 0.5 |
| 25 | `_propagate node:internal/async_local_storage/async_hooks:64` | 282.7 | 0.5 |
