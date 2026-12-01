#!/usr/bin/env bash
# Розгортання Property Workflows в Azure (Лаб. 2) після `terraform apply`:
#   1) образ застосунку → GitHub Container Registry (збирає .github/workflows/image.yml на push; тут лише чекаємо);
#   2) Azure Functions → zip-пакет (esbuild-бандл) → Function App;
#   3) VM → /opt/pw/deploy.sh через az vm run-command (секрети з Key Vault, міграції, статика в Blob, compose);
#   4) smoke: GET /api/health.
#   infra/deploy.sh                 усе;   SKIP_IMAGE=1 / SKIP_FUNCTIONS=1 / SKIP_VM=1 — пропустити крок
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd .. && pwd)
TAG=${TAG:-$(git -C "$ROOT" rev-parse --short HEAD)}
out() { terraform output -raw "$1"; }
RG=$(out resource_group)
VM=$(out vm_name)
FUNC=$(out function_app_name)
ASSETS=$(out asset_prefix)
URL=$(out app_url)
log() { echo "▸ $*"; }

if [[ -z "${SKIP_IMAGE:-}" ]]; then
  # ACR Tasks на Free Trial заборонені: образ збирає GitHub Actions на push. Адреса статики — змінна репозиторію.
  SHA=$(git -C "$ROOT" rev-parse HEAD)
  if [[ "$(gh variable get ASSET_PREFIX 2>/dev/null)" != "$ASSETS" ]]; then
    log "ASSET_PREFIX=$ASSETS → змінна репозиторію; перезбираємо образ"
    gh variable set ASSET_PREFIX --body "$ASSETS"
    gh workflow run image.yml --ref "$(git -C "$ROOT" branch --show-current)"
    sleep 10
  fi
  log "чекаємо образ $(out image_repository):$TAG (GitHub Actions, коміт $TAG)"
  RUN=""
  for _ in $(seq 1 30); do
    RUN=$(gh run list --workflow image.yml --commit "$SHA" --limit 1 --json databaseId -q '.[0].databaseId')
    [[ -n "$RUN" ]] && break
    sleep 10
  done
  [[ -n "$RUN" ]] || { echo "немає запуску image.yml для $SHA — запуште коміт" >&2; exit 1; }
  gh run watch "$RUN" --exit-status > /dev/null
fi

if [[ -z "${SKIP_FUNCTIONS:-}" ]]; then
  log "Azure Functions → $FUNC"
  (cd "$ROOT/functions" && npm ci --no-audit --no-fund --silent && node build.mjs)
  PKG=$(mktemp -d)
  cp "$ROOT/functions/host.json" "$PKG/"
  mkdir -p "$PKG/dist" && cp "$ROOT/functions/dist/index.js" "$PKG/dist/"
  # Пакет без залежностей (усе в бандлі) — рантайм не робить віддаленої збірки.
  printf '{ "name": "property-workflows-functions", "version": "0.1.0", "main": "dist/index.js" }\n' > "$PKG/package.json"
  (cd "$PKG" && zip -qr functions.zip host.json package.json dist)
  az functionapp deployment source config-zip --resource-group "$RG" --name "$FUNC" --src "$PKG/functions.zip" --output none
  rm -rf "$PKG"
fi

if [[ -z "${SKIP_VM:-}" ]]; then
  log "VM $VM: /opt/pw/deploy.sh $TAG"
  az vm run-command invoke --resource-group "$RG" --name "$VM" --command-id RunShellScript \
    --scripts "test -f /opt/pw/.ready || { echo 'cloud-init ще не завершився'; exit 1; }; /opt/pw/deploy.sh $TAG" \
    --query "value[].message" --output tsv
fi

log "smoke: $URL/api/health"
for _ in $(seq 1 30); do
  if curl -sf "$URL/api/health"; then echo; log "готово: $URL"; exit 0; fi
  sleep 5
done
echo "health-check не пройшов" >&2
exit 1
