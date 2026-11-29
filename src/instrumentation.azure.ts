// Лаб. 2: телеметрія в Azure Monitor (Application Insights + Log Analytics) — дистрибутив Azure Monitor OpenTelemetry.
// Вмикається, коли задано APPLICATIONINSIGHTS_CONNECTION_STRING (src/instrumentation.ts → register()). Ті самі span-и,
// що й у Лаб. 1 (Next.js + власні db.*, ai.*, auth.*), плюс автоінструментація HTTP, PostgreSQL (pg) і SDK Azure —
// виклик Service Bus несе контекст трасування (Diagnostic-Id), тож запит на VM, повідомлення й Azure Function
// складаються в один розподілений трейс. Журнал src/lib/log.ts іде сюди ж через OpenTelemetry Logs (таблиця AppTraces).
import { useAzureMonitor } from "@azure/monitor-opentelemetry";

// Ресурс (назва сервісу, версія, середовище) — через стандартні змінні OpenTelemetry: дистрибутив читає їх сам
// (власний Resource сюди не передаємо — у пакеті Azure інша мажорна версія @opentelemetry/resources).
process.env.OTEL_SERVICE_NAME ??= "property-workflows-web";
process.env.OTEL_RESOURCE_ATTRIBUTES ??= `service.version=${process.env.GIT_SHA ?? "local"},deployment.environment.name=${process.env.APP_ENV ?? "azure"}`;

// useAzureMonitor — не React hook, а функція ініціалізації SDK (така назва в пакеті Microsoft).
// eslint-disable-next-line react-hooks/rules-of-hooks
useAzureMonitor({
  azureMonitorExporterOptions: { connectionString: process.env.APPLICATIONINSIGHTS_CONNECTION_STRING },
  // Частка трейсів: 1 — усі (лаба); під великим навантаженням менше, щоб не платити за кожен запит.
  samplingRatio: Number(process.env.APPINSIGHTS_SAMPLING_RATIO ?? 1),
  tracesPerSecond: 0,
  enableLiveMetrics: true,
  instrumentationOptions: {
    http: { enabled: true },
    postgreSql: { enabled: true },
    azureSdk: { enabled: true },
  },
});

console.log(JSON.stringify({ event: "otel.started", ts: new Date().toISOString(), exporter: "azure-monitor" }));
