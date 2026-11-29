import { Avatar } from "@/components/ui/avatar";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Card } from "@/components/ui/card";
import { ProgressBar } from "@/components/ui/progress";
import { ProgressRing } from "@/components/ui/progress-ring";
import { StatusBadge } from "@/components/ui/status-badge";
import { CompletionGlow } from "@/components/ui/completion-glow";
import { canCompleteTask } from "@/lib/runs/access";
import { isLastRequiredTask } from "@/lib/runs/confirmation";
import { runStatusLabel, runStatusTone, templateVersionLabel } from "@/lib/runs/labels";
import { countProgress, formatProgress } from "@/lib/runs/progress";
import { groupBySection } from "@/lib/runs/sections";
import type { Viewer } from "@/lib/db/viewer";
import { ParseDocumentBlock, type DocumentActions } from "./parse-document-block";
import { SavedDocuments, type SavedDocumentRow } from "./saved-documents";
import { TaskActions } from "./task-actions";
import { TaskRow } from "./task-row";

export interface RunInfo {
  id: string;
  case_name: string;
  template_name: string;
  template_version: number | null;
  status: string;
  run_manager_id: string;
}

export interface RunTaskRow {
  id: string;
  section_name: string;
  section_position: number;
  position: number;
  name: string;
  required: boolean;
  assignee_id: string;
  status: string;
}

/** Тіло сторінки запуску: чекліст за секціями зліва, «Details» справа. Дані читає сторінка, тут лише вигляд. */
export function RunDetail({
  run,
  tasks,
  emailOf,
  viewer,
  completeTask,
  documents,
}: {
  run: RunInfo;
  tasks: RunTaskRow[];
  emailOf: Map<string, string | null>;
  viewer: Viewer;
  completeTask: (formData: FormData) => Promise<void>;
  /**
   * Зріз 4 «Parse a document» (AC-DOCAI-01…16): збережені записи й дії блоку передає сторінка — лише менеджеру
   * запуску й адміністратору (AC-DOCAI-14, 15); без них блоку й записів немає.
   */
  documents?: { actions: DocumentActions; rows: SavedDocumentRow[] };
}) {
  const sections = groupBySection(tasks);
  const progress = countProgress(tasks);
  const managerEmail = emailOf.get(run.run_manager_id);
  const assignees = [...new Set(tasks.map((t) => emailOf.get(t.assignee_id)).filter((e): e is string => Boolean(e)))];

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
      {/* «Details» із прогресом — першою і в розмітці (скрінрідер на телефоні чує прогрес до задач), на широкому екрані — праворуч. */}
      <CompletionGlow complete={run.status === "completed"} burst burstOrigin="left-8 top-[3.6rem]" className="lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1">
      <Card className="flex flex-col gap-4 p-4">
        <h2 className="text-heading">Details</h2>
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <ProgressRing done={progress.done} total={progress.total} className="size-6" />
            <span data-testid="run-progress" className="tabular text-heading">
              {formatProgress(progress)}
            </span>
          </div>
          <ProgressBar done={progress.done} total={progress.total} />
        </div>
        {/* Підпис над значенням; на телефоні — дві колонки (панель над задачами не з'їдає екран), email менеджера —
            на всю ширину, щоб не розривався. На широкому екрані — одна колонка вузької панелі. */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5 text-body lg:grid-cols-1 [&_dt]:mb-1 [&_dt]:text-meta [&_dt]:text-muted-foreground">
          <div className="min-w-0">
            <dt>Template</dt>
            <dd className="break-words">{run.template_name}</dd>
          </div>
          {/* AC-EDITOR-06: версія шаблону, з якої запущено, — «Template version N». */}
          <div>
            <dt>Version</dt>
            <dd data-testid="run-template-version">{templateVersionLabel(run.template_version)}</dd>
          </div>
          <div className="col-span-2 min-w-0 lg:col-span-1">
            <dt>Run manager</dt>
            <dd data-testid="run-manager" className="inline-flex min-w-0 items-center gap-1.5" title={managerEmail ?? undefined}>
              {managerEmail ? <Avatar email={managerEmail} /> : null}
              <span className="min-w-0 break-words">{managerEmail ?? "—"}</span>
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <StatusBadge status={runStatusTone(run.status)} data-testid="run-status">
                {runStatusLabel(run.status)}
              </StatusBadge>
            </dd>
          </div>
          <div>
            <dt>Assignees</dt>
            <dd>
              <AvatarStack emails={assignees} max={4} />
            </dd>
          </div>
        </dl>
      </Card>
      </CompletionGlow>
      <div className="flex flex-col gap-6 lg:col-start-1 lg:row-start-1">
        {sections.map((section) => {
          const doneInSection = section.tasks.filter((t) => t.status === "done").length;
          return (
            <section key={section.key} className="flex flex-col gap-2" data-testid="run-section" aria-labelledby={`s-${section.key}`}>
              <div className="flex items-center justify-between px-1">
                <h2 id={`s-${section.key}`} className="text-heading">
                  {section.name}
                </h2>
                {/* Лічильник секції — тим самим записом, що й прогрес запуску (глосарій PM: «N of M done»). */}
                <span className="tabular text-meta text-muted-foreground">
                  {formatProgress({ done: doneInSection, total: section.tasks.length })}
                </span>
              </div>
              <Card>
                <ul className="flex flex-col divide-y divide-border">
                  {section.tasks.map((task) => {
                    const assignee = emailOf.get(task.assignee_id);
                    return (
                      <TaskRow
                        key={task.id}
                        name={task.name}
                        required={task.required}
                        done={task.status === "done"}
                        mine={task.assignee_id === viewer.id}
                        meta={
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            {assignee ? <Avatar email={assignee} size="xs" /> : null}
                            <span className="min-w-0 break-words">{assignee ?? "—"}</span>
                          </span>
                        }
                      >
                        <TaskActions
                          runId={run.id}
                          task={task}
                          canEdit={canCompleteTask(viewer, task, run)}
                          needsConfirmation={isLastRequiredTask(task, tasks)}
                          completeTask={completeTask}
                        />
                      </TaskRow>
                    );
                  })}
                </ul>
              </Card>
            </section>
          );
        })}
        {documents ? (
          <>
            <ParseDocumentBlock runId={run.id} actions={documents.actions} />
            <SavedDocuments rows={documents.rows} emailOf={emailOf} />
          </>
        ) : null}
      </div>
    </div>
  );
}

