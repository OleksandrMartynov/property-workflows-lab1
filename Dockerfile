# syntax=docker/dockerfile:1
# Образ застосунку: збірка Next.js + custom server (метрики /metrics) + локальна база PGlite у томі /data.
ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# Лаб. 2: адреса статики в Azure Blob Storage (next.config.mjs → assetPrefix); порожньо — статику віддає сервер.
ARG ASSET_PREFIX=""
ENV ASSET_PREFIX=${ASSET_PREFIX} \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PGLITE_DATA_DIR=/data/pglite
WORKDIR /app
# npm/npx/corepack у рантаймі не потрібні (запуск — `node server.mjs`), а їхні вкладені залежності (pacote, sigstore,
# brace-expansion, ip-address…) Trivy позначав як HIGH. Прибираємо їх і оновлюємо пакети Alpine.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
 && addgroup -S app && adduser -S app -G app && mkdir -p /data && chown app:app /data
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/.next ./.next
COPY --from=build /app/package.json /app/server.mjs /app/next.config.mjs /app/otel-preload.mjs ./
COPY --from=build /app/db ./db
COPY --from=build /app/src/lib/observability/registry.mjs ./src/lib/observability/registry.mjs
# Лаб. 2: вивантаження статики в Blob (той самий образ — ті самі хеші файлів); міграції — db/migrate-cli.mjs.
COPY --from=build /app/scripts/publish-assets.mjs ./scripts/publish-assets.mjs
# next.config.mjs читається й під час роботи сервера: ASSET_PREFIX має збігатися з тим, з яким зібрано .next.
ARG GIT_SHA=local
ARG ASSET_PREFIX=""
ENV GIT_SHA=${GIT_SHA} \
    ASSET_PREFIX=${ASSET_PREFIX}
USER app
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
# --import: телеметрія Azure Monitor стартує до застосунку (див. otel-preload.mjs); без змінних Azure — без змін.
CMD ["node", "--import", "./otel-preload.mjs", "server.mjs"]
