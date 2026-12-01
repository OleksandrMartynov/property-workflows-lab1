// Лаб. 2: телеметрія Azure Monitor — до старту застосунку (`node --import ./otel-preload.mjs server.mjs`).
// OpenTelemetry інструментує модуль http у момент його першого підключення; якщо вмикати SDK пізніше (у register()
// Next.js), http уже завантажений і вхідні запити не потрапляють в Application Insights (таблиця AppRequests порожня,
// є лише залежності). Тут SDK стартує першим, тож запит VM → PostgreSQL / Service Bus — один розподілений трейс.
// Без APPLICATIONINSIGHTS_CONNECTION_STRING нічого не робить (локально, CI).
if (process.env.APPLICATIONINSIGHTS_CONNECTION_STRING) {
  process.env.OTEL_SERVICE_NAME ??= "property-workflows-web";
  process.env.OTEL_RESOURCE_ATTRIBUTES ??= `service.version=${process.env.GIT_SHA ?? "local"},deployment.environment.name=${process.env.APP_ENV ?? "azure"}`;
  const { useAzureMonitor } = await import("@azure/monitor-opentelemetry");
  // useAzureMonitor — не React hook, а функція ініціалізації SDK (така назва в пакеті Microsoft).
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useAzureMonitor({
    azureMonitorExporterOptions: { connectionString: process.env.APPLICATIONINSIGHTS_CONNECTION_STRING },
    samplingRatio: Number(process.env.APPINSIGHTS_SAMPLING_RATIO ?? 1),
    tracesPerSecond: 0,
    enableLiveMetrics: true,
    instrumentationOptions: { http: { enabled: true }, postgreSql: { enabled: true }, azureSdk: { enabled: true } },
  });
  globalThis.__pwAzureMonitor = true;
  console.log(JSON.stringify({ event: "otel.started", ts: new Date().toISOString(), exporter: "azure-monitor", mode: "preload" }));
}
