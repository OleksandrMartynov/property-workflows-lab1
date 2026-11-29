import { notFound } from "next/navigation";
import type { requireViewer } from "@/lib/db/viewer";
import { isUuid } from "@/lib/templates/current";
import { PageShell } from "@/app/_components/ui";
import { FlashNotice } from "@/components/ui/flash-notice";
import { DoneTaskNotice } from "./done-task-notice";
import { completeTask } from "../../actions";
import { morphName } from "@/components/ui/motion";
import { VendorRunDetail } from "./vendor-run-detail";

// Блоку «Parse a document» підрядник не бачить і не викликає (AC-DOCAI-14, 16): його тут немає.

type ViewerSession = Awaited<ReturnType<typeof requireViewer>>;

/**
 * Сторінка запуску для підрядника (AC-VENDOR-04, AC-VENDOR-05, AC-VENDOR-06, AC-VENDOR-11): лише його задачі (RLS run_tasks),
 * назва випадку як заголовок і «Your tasks: N of K done»; статусу запуску, назви й версії шаблону немає (AC-VENDOR-11). Назва
 * випадку — із vendor_runs (рядка runs із шаблоном і версією база йому не віддає); запуск без його задач —
 * 0 рядків → notFound() і «Run not found».
 */
export async function VendorRunPage({
  id,
  message,
  doneTaskId,
  db,
  viewer,
}: { id: string; message?: string | null; doneTaskId?: string | null } & ViewerSession) {
  // Адреса не uuid — такого запуску немає (без звернення до бази); збій бази — помилка, а не «Run not found».
  if (!isUuid(id)) notFound();
  const [mine, taskRows, last] = await Promise.all([
    db.rpc("vendor_runs", { p_run_id: id }),
    db
      .from("run_tasks")
      .select("id, section_name, section_position, position, name, required, assignee_id, status")
      .eq("run_id", id)
      .order("section_position")
      .order("position"),
    db.rpc("run_last_required_task", { p_run_id: id }),
  ]);
  const failed = [mine, taskRows, last].find((result) => result.error);
  if (failed?.error) throw failed.error;
  const run = mine.data?.[0];
  const tasks = taskRows.data;
  const lastRequired = last.data;
  if (!run) notFound();

  return (
    <PageShell
      title={run.case_name}
      titleMorph={morphName("run", run.id)}
      back={{ href: "/runs", label: "Runs" }}
    >
      <DoneTaskNotice tasks={tasks ?? []} done={doneTaskId ? "task" : undefined} task={doneTaskId ?? undefined} />
      {message ? (
        <FlashNotice kind="error" clear={["error"]}>
          {message}
        </FlashNotice>
      ) : null}
      <VendorRunDetail run={run} tasks={tasks ?? []} lastRequiredTaskId={lastRequired ?? null} viewer={viewer} completeTask={completeTask} />
    </PageShell>
  );
}
