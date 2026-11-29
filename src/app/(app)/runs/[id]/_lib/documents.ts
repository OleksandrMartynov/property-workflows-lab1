import type { requireViewer } from "@/lib/db/viewer";

type Db = Awaited<ReturnType<typeof requireViewer>>["db"];

/** Збережені записи документів запуску, новіший — першим (AC-DOCAI-04); помилка бази — сторінка помилки. */
export async function loadRunDocuments(db: Db, runId: string) {
  const { data, error } = await db
    .from("run_documents")
    .select("id, kind, phone, description, category, urgency, items, total, saved_by, saved_at")
    .eq("run_id", runId)
    .order("saved_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}
