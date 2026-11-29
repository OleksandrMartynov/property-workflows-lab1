// Golden cases PM (solomchaak/property-workflows-spec#40) — тепер регресійні тести локальної заглушки AI: ті самі 10
// документів, ті самі очікувані поля (status, kind, phone, category, urgency, items, total, notes) після правил коду.
import { describe, expect, it } from "vitest";
import { proposeDraft } from "@/lib/ai/draft";
import cases from "./fixtures/golden/cases.json";

type GoldenCase = { id: string; input: string; expected: Record<string, unknown> };

describe("Заглушка AI проходить golden cases PM", () => {
  for (const c of cases as GoldenCase[]) {
    it(`${c.id}: ${c.input.slice(0, 50)}…`, async () => {
      const result = await proposeDraft({ text: c.input }, { latencyMs: 0 });
      expect(result).toMatchObject({ ok: true, draft: c.expected });
    });
  }
});
