#!/usr/bin/env bash
# Наскрізна перевірка Лаб. 2 в Azure: на VM у контейнері з образом застосунку запускає scripts/azure/e2e-document.mjs —
# N документів → Blob + черга Service Bus → Azure Function → результат у PostgreSQL.
#   bash infra/e2e.sh        # один документ
#   bash infra/e2e.sh 200    # сплеск зі 200 документів
set -euo pipefail
cd "$(dirname "$0")/.."
COUNT=${1:-1}
[[ "$COUNT" =~ ^[0-9]+$ ]] || { echo "usage: $0 [count]" >&2; exit 2; }
RG=$(terraform -chdir=infra output -raw resource_group 2>/dev/null || echo rg-pwlab2)
SUFFIX=$(terraform -chdir=infra output -raw vm_name 2>/dev/null | sed 's/^vm-//' || true)
SUFFIX=${SUFFIX:-pwlab29fcpz}
B64=$(base64 < scripts/azure/e2e-document.mjs | tr -d '\n')
SCRIPT=$(mktemp)
trap 'rm -f "$SCRIPT"' EXIT
cat > "$SCRIPT" <<EOF
set -e
cd /opt/pw
echo '$B64' | base64 -d > e2e.mjs
IMAGE=\$(docker inspect pw-app-1 --format '{{.Config.Image}}')
docker run --rm --env-file app.env -e E2E_COUNT=$COUNT \
  -e AZURE_STORAGE_BLOB_ENDPOINT=https://st$SUFFIX.blob.core.windows.net \
  -e AZURE_SERVICEBUS_NAMESPACE=sb-$SUFFIX.servicebus.windows.net \
  -v /opt/pw/e2e.mjs:/app/e2e.mjs:ro "\$IMAGE" node e2e.mjs
EOF
echo "→ $COUNT document(s) through Blob → Service Bus → Azure Function → PostgreSQL ..."
az vm run-command invoke -g "$RG" -n "vm-$SUFFIX" --command-id RunShellScript --scripts @"$SCRIPT" \
  --query "value[0].message" -o tsv | grep -E '"event"|rror'
