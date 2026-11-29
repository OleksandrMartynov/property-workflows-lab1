// @ts-check
// .mjs, а не .ts: custom server (server.mjs) читає конфіг під час запуску, а в образі Docker немає TypeScript.

/** @type {import("next").NextConfig} */
const nextConfig = {
  // PGlite вантажить WASM і дані з власного пакета, OTel SDK і клієнт Prometheus — модулі Node.js з глобальним станом:
  // не бандлимо їх, а беремо з node_modules (той самий екземпляр, що й у server.mjs).
  serverExternalPackages: [
    "@electric-sql/pglite",
    "@prometheus-io/client",
    "@opentelemetry/sdk-node",
    "@opentelemetry/exporter-trace-otlp-http",
    // Лаб. 2: драйвер PostgreSQL і SDK Azure — Node-модулі з власними з'єднаннями й глобальним станом (один екземпляр).
    "pg",
    "@azure/identity",
    "@azure/storage-blob",
    "@azure/service-bus",
    "@azure/monitor-opentelemetry",
  ],
  // Лаб. 2: статика (/_next/static) — з Azure Blob Storage (Static Content Hosting): адресу задає збірка образу
  // (ASSET_PREFIX=https://<акаунт>.blob.core.windows.net/assets), файли вивантажує scripts/publish-assets.mjs.
  // Порожньо — статику віддає сам сервер (локально, Лаб. 1).
  assetPrefix: process.env.ASSET_PREFIX || undefined,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
