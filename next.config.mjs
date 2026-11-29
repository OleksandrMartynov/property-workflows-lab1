// @ts-check
// .mjs, а не .ts: custom server (server.mjs) читає конфіг під час запуску, а в образі Docker немає TypeScript.

/** @type {import("next").NextConfig} */
const nextConfig = {
  // PGlite вантажить WASM і дані з власного пакета, OTel SDK і клієнт Prometheus — модулі Node.js з глобальним станом:
  // не бандлимо їх, а беремо з node_modules (той самий екземпляр, що й у server.mjs).
  serverExternalPackages: ["@electric-sql/pglite", "@prometheus-io/client", "@opentelemetry/sdk-node", "@opentelemetry/exporter-trace-otlp-http"],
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
