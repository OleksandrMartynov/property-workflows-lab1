import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/ui/status-badge";
import { runStatusLabel, runStatusTone } from "@/lib/runs/labels";
import { canParseDocuments } from "@/lib/runs/access";
import { errorMessage } from "@/lib/runs/messages";
import { isVendor, requireViewer } from "@/lib/db/viewer";
import { isUuid } from "@/lib/templates/current";
import { PageShell } from "@/app/_components/ui";
import { morphName } from "@/components/ui/motion";
import { FlashNotice } from "@/components/ui/flash-notice";
import { DoneTaskNotice } from "./_components/done-task-notice";
import { completeTask } from "../actions";
import { pollDocumentDraft, requestDocumentDraft, saveRunDocument } from "./document-actions";
import { loadRunDocuments } from "./_lib/documents";
import { RunDetail } from "./_components/run-detail";
import { VendorRunPage } from "./_components/vendor-run-page";

// «Parse a document» (зріз 4, AC-DOCAI-01…16): дії передаємо в дерево явно — клієнтський блок без імпорту серверного коду.
const DOCUMENT_ACTIONS = { requestDraft: requestDocumentDraft, pollDraft: pollDocumentDraft, save: saveRunDocument };

// Сторінка запуску: AC-RUN-02, AC-RUN-12 (задачі й секції — копія на момент запуску), AC-RUN-04…09 (менеджер запуску й
// виконавці), AC-TASK-05 (прогрес «N of M done»), AC-TASK-08 (статус кожної задачі), AC-TASK-01…03, 07, 18 (позначка
// виконаною лише на дозволених задачах), AC-TASK-11 (email виконавця), AC-TASK-12 (групи за секціями), AC-TASK-15
// («required» / «optional»). Чужий запуск RLS не віддає — notFound() і «Run not found» (AC-TASK-10, not-found.tsx).
export default async function RunPage({ params, searchParams }: PageProps<"/runs/[id]">) {
  const [{ id }, { error, done, task }] = await Promise.all([params, searchParams]);
  const { db, viewer } = await requireViewer();
  const message = errorMessage(error);

  // AC-VENDOR-04, AC-VENDOR-05, AC-VENDOR-06: сторінка запуску очима підрядника — окремий компонент.
  // Серверний компонент без хуків — викликаємо як функцію: сторінка повертає вже готове дерево.
  if (isVendor(viewer.role)) return await VendorRunPage({ id, message, doneTaskId: done === "task" && typeof task === "string" ? task : null, db, viewer });

  // Некоректний id — одразу «Run not found», без запитів (інакше Postgres дав би загальну помилку).
  if (!isUuid(id)) notFound();
  // Запуск, задачі й користувачі — одним кроком: задачі від рядка запуску не залежать (−1 round-trip). Чужий запуск
  // RLS не віддає ні рядком, ні задачами.
  const [{ data: run }, { data: tasks }, { data: users }] = await Promise.all([
    db
      .from("runs")
      .select("id, case_name, template_name, template_version, status, run_manager_id, created_at")
      .eq("id", id)
      .maybeSingle(),
    db
      .from("run_tasks")
      .select("id, section_name, section_position, position, name, required, assignee_id, status")
      .eq("run_id", id)
      .order("section_position")
      .order("position"),
    db.rpc("list_assignable_users"),
  ]);
  if (!run) notFound();
  const emailOf = new Map((users ?? []).map((u) => [u.id, u.email]));
  // AC-DOCAI-14, 15: блок і записи — лише менеджеру цього запуску й адміністратору; RLS run_documents те саме.
  const documents = canParseDocuments(viewer, run) ? { actions: DOCUMENT_ACTIONS, rows: await loadRunDocuments(db, run.id) } : undefined;

  return (
    <PageShell
      title={run.case_name}
      titleMorph={morphName("run", run.id)}
      description={run.template_name}
      back={{ href: "/runs", label: "Runs" }}
      actions={<StatusBadge status={runStatusTone(run.status)}>{runStatusLabel(run.status)}</StatusBadge>}
    >
      {done === "launched" ? (
        <FlashNotice kind="success" clear={["done"]}>
          Run launched.
        </FlashNotice>
      ) : null}
      <DoneTaskNotice tasks={tasks ?? []} done={done} task={task} />
      {message ? (
        <FlashNotice kind="error" clear={["error"]}>
          {message}
        </FlashNotice>
      ) : null}
      <RunDetail run={run} tasks={tasks ?? []} emailOf={emailOf} viewer={viewer} completeTask={completeTask}
        documents={documents}
      />
    </PageShell>
  );
}
