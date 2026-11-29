import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PlayIcon } from "@/components/ui/icons";
import { canManageTemplates, isVendor, requireViewer } from "@/lib/db/viewer";
import { Forbidden } from "@/app/_components/forbidden";
import { findTemplateDraft, isUuid, loadCurrentVersions, loadVersionTasks } from "@/lib/templates/current";
import { PageShell } from "@/app/_components/ui";
import { morphName } from "@/components/ui/motion";
import { shownName } from "@/lib/templates/display-name";
import { TemplateView } from "./_components/template-view";

// Сторінка шаблону лише для читання (AC-EDITOR-02): назва, «Version N», секції із задачами («required» / «optional») і
// «Launch» — тільки поточна версія. Менеджеру база не віддає ні незбережених змін, ні старих версій, ні шаблону без
// збереженої версії (RLS, ADR 0006): такий шаблон — «Template not found» без жодної секції чи задачі (AC-EDITOR-16).
export const metadata = { title: "Template" };

export default async function TemplatePage({ params }: PageProps<"/templates/[id]">) {
  const [{ id }, { db, viewer }] = await Promise.all([params, requireViewer()]);
  // Q12 (add-vendor): шаблону підрядник не бачить (матриця прав «See templates» — «—»), як і списку (AC-VENDOR-08).
  if (isVendor(viewer.role)) return <Forbidden title="Template" role={viewer.role} />;
  if (!isUuid(id)) notFound();

  const [current] = await loadCurrentVersions(db, [id]);
  if (!current) {
    // Адміністратор ще не збереженого шаблону працює в редакторі; менеджер — «Template not found».
    if (canManageTemplates(viewer.role)) {
      if (await findTemplateDraft(db, id)) redirect(`/templates/${id}/edit`);
    }
    notFound();
  }

  const tasks = await loadVersionTasks(db, [current.versionId]);

  return (
    <PageShell
      title={shownName(current.name, "template")}
      titleMorph={morphName("template", id)}
      back={{ href: "/templates", label: "Templates" }}
      description={
        <Badge variant="outline" className="tabular">
          {`Version ${current.number}`}
        </Badge>
      }
      actions={
        <Link href={`/templates/${id}/launch`} className={buttonVariants({ variant: "default" })}>
          <PlayIcon />
          Launch
        </Link>
      }
    >
      <TemplateView tasks={tasks} />
    </PageShell>
  );
}
