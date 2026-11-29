#!/usr/bin/env bash
# Тривалий (soak) тест на витоки пам'яті (Лаб. 1):
#   сервер з --heapsnapshot-signal → CYCLES циклів навантаження (кожен сценарій по STEP с) → heap snapshot після першого
#   й після останнього циклу → семпли /metrics раз на секунду весь час → порівняння знімків (scripts/heap-diff.mjs).
#   scripts/soak-test.sh [label]        результати — reports/soak/<label>/
set -euo pipefail
LABEL=${1:-soak}
PORT=${PORT:-3100}
CYCLES=${CYCLES:-4}
STEP=${STEP:-45}
SCENARIOS=${SCENARIOS:-home,runs,run,templates}
OUT=reports/soak/$LABEL
mkdir -p "$OUT"
export PGLITE_DATA_DIR=${PGLITE_DATA_DIR:-$PWD/.data/soak-$LABEL}
rm -rf "$PGLITE_DATA_DIR"
find "$OUT" -maxdepth 1 -name "*.heapsnapshot" -delete 2>/dev/null || true

N=$(echo "$SCENARIOS" | tr ',' '\n' | wc -l | tr -d ' ')
CYCLE_SECONDS=$(( N * (STEP + 2) ))
TOTAL=$(( CYCLES * CYCLE_SECONDS + 40 ))

# Next.js шукає збірку в поточному каталозі, тож сервер стартує з кореня, а знімки йдуть у $OUT (--diagnostic-dir).
SEED_RUNS=${SEED_RUNS:-1000} PORT=$PORT AI_STUB_LATENCY_MS=0 \
  node --heapsnapshot-signal=SIGUSR2 --diagnostic-dir="$OUT" server.mjs > "$OUT/server.log" 2>&1 &
PID=$!
trap 'kill -INT "$PID" 2>/dev/null || true' EXIT
for _ in $(seq 1 120); do curl -sf "http://localhost:$PORT/api/health" > /dev/null && break; sleep 0.5; done
kill -0 "$PID" 2>/dev/null && curl -sf "http://localhost:$PORT/api/health" > /dev/null || { echo "server did not start"; tail -20 "$OUT/server.log"; exit 1; }
echo "server pid $PID, $CYCLES cycles × $CYCLE_SECONDS s"

node scripts/sample-metrics.mjs --url "http://localhost:$PORT" --pid "$PID" --seconds "$TOTAL" --out "$OUT/samples.csv" > /dev/null &
SAMPLER=$!

count_snapshots() { find "$OUT" -maxdepth 1 -name 'Heap.*.heapsnapshot' | wc -l | tr -d ' '; }
snapshot() {
  local before f size last=-1
  before=$(count_snapshots)
  kill -USR2 "$PID"
  # Запис знімка блокує процес; чекаємо новий файл Heap.*.heapsnapshot, доки його розмір не перестане змінюватися.
  for _ in $(seq 1 240); do
    [[ $(count_snapshots) -gt $before ]] && break
    sleep 0.5
  done
  f=$(find "$OUT" -maxdepth 1 -name 'Heap.*.heapsnapshot' -newer "$OUT/server.log" | sort | tail -1)
  while true; do size=$(stat -f %z "$f" 2>/dev/null || stat -c %s "$f"); [[ $size == "$last" ]] && break; last=$size; sleep 2; done
  mv "$f" "$OUT/$1.heapsnapshot"
  echo "snapshot $1 ($(( size / 1048576 )) MB)"
}

for c in $(seq 1 "$CYCLES"); do
  node scripts/load-test.mjs --url "http://localhost:$PORT" --duration "$STEP" --connections 10 --scenario "$SCENARIOS" --out "$OUT/load-$c" \
    | grep -E "rps" | grep -v "│" || true
  echo "cycle $c done"
  # MID_SNAPSHOT=0 — контрольний прогін без проміжного знімка (знімок вмикає відстеження об'єктів у V8 і сповільнює GC).
  if [[ $c -eq 1 && ${MID_SNAPSHOT:-1} == 1 ]]; then snapshot after-cycle-1; fi
done
snapshot "after-cycle-$CYCLES"

wait $SAMPLER || true
kill -INT "$PID" 2>/dev/null || true
wait || true
[[ -f "$OUT/after-cycle-1.heapsnapshot" ]] && node --max-old-space-size=8192 scripts/heap-diff.mjs "$OUT/after-cycle-1.heapsnapshot" "$OUT/after-cycle-$CYCLES.heapsnapshot" --md "$OUT/heap-diff.md"
echo "Готово: $OUT"
