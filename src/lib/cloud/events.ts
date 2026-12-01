// Події домену для серверних дій (Лаб. 2). Публікація — через after(): уже після відповіді користувачу, тож
// Service Bus не додає затримки дії, а його недоступність не ламає її (подія губиться з записом у журнал; гарантію
// доставки дав би шаблон Transactional Outbox — див. звіт Лаб. 2, «майбутні оптимізації»).
import { after } from "next/server";
import { logEvent } from "@/lib/log";
import type { DomainEventType } from "./azure";
import { cloudConfig } from "./config";

const FAILURE_SCHEMA = { type: "token", code: "token" } as const;

export function emitDomainEvent(type: DomainEventType, data: Record<string, string | number | boolean | null>): void {
  const config = cloudConfig();
  if (!config) return; // локальний режим: подій нікому слухати
  after(async () => {
    try {
      const { publishDomainEvent } = await import("./azure");
      await publishDomainEvent(config, type, data);
    } catch (error) {
      const code = (error as { code?: string; name?: string })?.code ?? (error as Error)?.name ?? "unknown";
      logEvent("event.publish_failed", { type, code }, FAILURE_SCHEMA, "warn");
    }
  });
}
