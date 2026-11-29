#!/usr/bin/env bash
# Lighthouse (Лаб. 1): продуктивність клієнтської частини — Core Web Vitals, доступність, best practices.
# Застосунок має працювати (npm run build && npm start). Сторінки після входу відкриваються з cookie сесії менеджера,
# підписаною тим самим SESSION_SECRET, що й у застосунку (як у scripts/load-test.mjs).
#   scripts/lighthouse.sh [label]              результати — reports/lighthouse/<label>/ (HTML + JSON + summary.md)
#   PRESET=desktop scripts/lighthouse.sh desk  десктопний профіль замість мобільного з тротлінгом
set -euo pipefail
LABEL=${1:-mobile}
URL=${URL:-http://localhost:3000}
PAGES=${PAGES:-/login,/,/runs,/templates}
OUT=reports/lighthouse/$LABEL
mkdir -p "$OUT"

COOKIE=$(node -e '
const { createHmac } = require("node:crypto");
const secret = process.env.SESSION_SECRET?.trim() || "dev-only-session-secret-change-me";
const payload = `a0000000-0000-0000-0000-000000000002.${Math.floor(Date.now() / 1000) + 3600}`;
process.stdout.write(`pw_session=${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`);')

PRESET_ARGS=()
[[ "${PRESET:-}" == "desktop" ]] && PRESET_ARGS=(--preset=desktop)

for p in ${PAGES//,/ }; do
  name=$(echo "$p" | sed 's#^/$#home#; s#^/##; s#/#-#g')
  headers='{}'
  [[ "$p" != "/login" ]] && headers="{\"Cookie\":\"$COOKIE\"}"
  npx -y lighthouse@12.8.2 "$URL$p" ${PRESET_ARGS[@]+"${PRESET_ARGS[@]}"} --quiet --chrome-flags="--headless=new" \
    --only-categories=performance,accessibility,best-practices --extra-headers="$headers" \
    --output=json --output=html --output-path="$OUT/$name" > /dev/null
  echo "lighthouse $p → $OUT/$name.report.html"
done

node -e '
const fs = require("node:fs"); const path = require("node:path");
const dir = process.argv[1];
const rows = fs.readdirSync(dir).filter((f) => f.endsWith(".report.json")).map((f) => {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const a = r.audits, c = r.categories, ms = (k) => Math.round(a[k].numericValue);
  return `| ${new URL(r.finalDisplayedUrl).pathname} | ${Math.round(c.performance.score * 100)} | ${Math.round(c.accessibility.score * 100)} | ${Math.round(c["best-practices"].score * 100)} | ${ms("first-contentful-paint")} | ${ms("largest-contentful-paint")} | ${ms("total-blocking-time")} | ${a["cumulative-layout-shift"].numericValue.toFixed(3)} | ${Math.round(a["total-byte-weight"].numericValue / 1024)} |`;
});
const md = ["| Сторінка | Perf | A11y | BP | FCP, мс | LCP, мс | TBT, мс | CLS | Вага, КБ |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|", ...rows].join("\n");
fs.writeFileSync(path.join(dir, "summary.md"), md + "\n"); console.log(md);' "$OUT"
