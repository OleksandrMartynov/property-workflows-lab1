Профіль: reports/perf/baseline-cpuprof/CPU.20261129.125820.4822.0.001.cpuprofile
Тривалість: 57506.4 мс, семплів: 51298

| Шар | Самочас, мс | % |
|---|---:|---:|
| PGlite (Postgres WASM) | 39682.4 | 69.0 |
| idle | 12158.3 | 21.1 |
| Next.js / React | 1795.6 | 3.1 |
| V8/native | 1390.6 | 2.4 |
| Node.js core | 1224.2 | 2.1 |
| GC | 676.7 | 1.2 |
| застосунок (зібраний код) | 493.6 | 0.9 |
| інші пакети | 76.6 | 0.1 |
| застосунок | 8.4 | 0.0 |

| # | Функція (файл:рядок) | Самочас, мс | % |
|---:|---|---:|---:|
| 1 | `(idle) :0` | 12158.3 | 21.1 |
| 2 | `wasm-function[2965] wasm://wasm/0267bb86:1` | 2131.4 | 3.7 |
| 3 | `wasm-function[718] wasm://wasm/0267bb86:1` | 1615.3 | 2.8 |
| 4 | `wasm-function[663] wasm://wasm/0267bb86:1` | 1430.7 | 2.5 |
| 5 | `wasm-function[3104] wasm://wasm/0267bb86:1` | 1416.8 | 2.5 |
| 6 | `hn @electric-sql/pglite/dist/chunk-2BOC2OMW.js:1` | 1342.9 | 2.3 |
| 7 | `wasm-function[10309] wasm://wasm/0267bb86:1` | 1170.6 | 2.0 |
| 8 | `wasm-function[3263] wasm://wasm/0267bb86:1` | 1028.6 | 1.8 |
| 9 | `wasm-function[3847] wasm://wasm/0267bb86:1` | 804.1 | 1.4 |
| 10 | `wasm-function[10398] wasm://wasm/0267bb86:1` | 739.6 | 1.3 |
| 11 | `wasm-function[13295] wasm://wasm/0267bb86:1` | 677.3 | 1.2 |
| 12 | `(garbage collector) :0` | 676.7 | 1.2 |
