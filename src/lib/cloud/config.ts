// Налаштування хмарної інтеграції (Лаб. 2) — окремо від SDK Azure (azure.ts): цей модуль легкий і не server-only,
// тож його можуть імпортувати серверні дії та тести, а SDK вантажиться динамічно лише в хмарному режимі.
// Без змінних AZURE_* інтеграція вимкнена (cloudConfig() === null): локально й у тестах застосунок працює як у Лаб. 1.

export type CloudConfig = {
  blobEndpoint: string;
  documentsContainer: string;
  serviceBusNamespace: string;
  documentQueue: string;
  eventsTopic: string;
};

/** Налаштування з оточення; null — хмарна інтеграція вимкнена (локальний режим). */
export function cloudConfig(env: NodeJS.ProcessEnv = process.env): CloudConfig | null {
  const blobEndpoint = env.AZURE_STORAGE_BLOB_ENDPOINT?.trim();
  const serviceBusNamespace = env.AZURE_SERVICEBUS_NAMESPACE?.trim();
  if (!blobEndpoint || !serviceBusNamespace) return null;
  return {
    blobEndpoint,
    serviceBusNamespace,
    documentsContainer: env.DOCUMENTS_CONTAINER?.trim() || "documents",
    documentQueue: env.DOCUMENT_PARSE_QUEUE?.trim() || "document-parse",
    eventsTopic: env.DOMAIN_EVENTS_TOPIC?.trim() || "domain-events",
  };
}
