#!/usr/bin/env bash
# Відтворюваний прогін аналізу продуктивності (Лаб. 1):
#   1) свіжа локальна база з SEED_RUNS запусками; 2) сервер (опційно під --cpu-prof);
#   3) семплер /metrics + /proc (CPU, пам'ять, I/O); 4) autocannon по сценаріях; 5) зупинка й зведення профілю.
#   scripts/perf-run.sh <label> [--cpu-prof]        результати — reports/perf/<label>/
set -euo pipefail
LABEL=${1:-baseline}
PROFILE=${2:-}
PORT=${PORT:-3100}
SEED=${SEED_RUNS:-1000}
DURATION=${DURATION:-15}
CONNECTIONS=${CONNECTIONS:-10}
OUT=reports/perf/$LABEL
mkdir -p "$OUT"
export PGLITE_DATA_DIR=${PGLITE_DATA_DIR:-$PWD/.data/perf-$LABEL}
rm -rf "$PGLITE_DATA_DIR"

NODE_ARGS=()
[[ "$PROFILE" == "--cpu-prof" ]] && NODE_ARGS=(--cpu-prof --cpu-prof-dir="$OUT")
SEED_RUNS=$SEED PORT=$PORT AI_STUB_LATENCY_MS=0 node "${NODE_ARGS[@]}" server.mjs > "$OUT/server.log" 2>&1 &
PID=$!
for _ in $(seq 1 60); do curl -sf "http://localhost:$PORT/api/health" > /dev/null && break; sleep 0.5; done
STARTUP=$(curl -sf "http://localhost:$PORT/api/health")
echo "$STARTUP" > "$OUT/health.json"

SCENARIOS=${SCENARIOS:-health,home,runs,run,templates,metrics}
N=$(echo "$SCENARIOS" | tr ',' '\n' | wc -l)
SAMPLE_SECONDS=$(( N * (DURATION + 1) + 8 ))
node scripts/sample-metrics.mjs --url "http://localhost:$PORT" --pid "$PID" --seconds "$SAMPLE_SECONDS" --out "$OUT/samples.csv" &
SAMPLER=$!
sleep 3
node scripts/load-test.mjs --url "http://localhost:$PORT" --duration "$DURATION" --connections "$CONNECTIONS" --scenario "$SCENARIOS" --out "$OUT"
wait $SAMPLER
curl -sf "http://localhost:$PORT/metrics" > "$OUT/metrics.txt"
kill -INT $PID; wait $PID || true
if [[ "$PROFILE" == "--cpu-prof" ]]; then
  node scripts/cpuprofile-summary.mjs "$(ls -t "$OUT"/*.cpuprofile | head -1)" --md "$OUT/cpu-profile.md" --json "$OUT/cpu-profile.json" > /dev/null
fi
echo "Готово: $OUT"
