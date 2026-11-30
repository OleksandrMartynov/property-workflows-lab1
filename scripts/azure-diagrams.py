# Діаграми Лаб. 2 (draw.io + SVG з однаковою геометрією): архітектура рішення в Azure і варіанти використання.
# Використовує той самий генератор, що й C4-діаграми Лаб. 1 (scripts/c4-diagrams.py).
#   python3 scripts/azure-diagrams.py [docs/architecture/lab2]
import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("c4", ROOT / "scripts" / "c4-diagrams.py")
c4 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c4)
Page = c4.Page

# ================= Архітектура в Azure =================
a = Page("Azure — архітектура", 1920, 1130, "Property Workflows в Azure: архітектура рішення й інтеграція хмарних сервісів")
a.node("user", "person", 40, 170, 230, 120, "Користувач", "Person · браузер", "менеджер, адміністратор, підрядник")
a.node("az", "boundary", 320, 70, 1300, 900, "Microsoft Azure · Sweden Central · rg-pwlab2",
       "інфраструктура — Terraform; доступ між сервісами — Managed Identity + RBAC, без ключів")
a.node("vm", "az", 360, 170, 380, 140, "Віртуальна машина", "Azure VM · B2ts_v2 · Ubuntu 24.04 · Docker",
       "Caddy (HTTPS, Let's Encrypt) → вебзастосунок Next.js + server.mjs")
a.node("kv", "az", 820, 170, 300, 120, "Key Vault", "Secrets", "рядки підключення до бази, сесійний секрет, ключ OpenRouter")
a.node("mon", "az", 1200, 170, 380, 140, "Azure Monitor", "Application Insights + Log Analytics",
       "запити, залежності, трейси, журнали VM, Functions і Service Bus")
a.node("pg", "db", 360, 400, 380, 150, "PostgreSQL Flexible Server", "Azure Database for PostgreSQL · B2s · v16",
       "таблиці, RLS, SQL-функції; ролі pw_app і pw_worker")
a.node("sb", "az", 820, 380, 340, 190, "Service Bus", "Standard · Pub/Sub",
       "черга document-parse\ntopic domain-events:\nпідписки notifications, audit")
a.node("blob", "az", 360, 660, 380, 160, "Blob Storage", "Object Storage",
       "assets — статика сайту\ndocuments — тексти на розбір\naudit — архів подій")
a.node("func", "az", 820, 660, 340, 210, "Azure Functions", "Flex Consumption · Node.js 22",
       "parseDocument — черга\nnotifyOnDomainEvent — topic\narchiveDomainEvent — topic\nmaintenance — таймер щогодини")
a.node("dev", "person", 1680, 150, 210, 100, "Розробник", "Person", "git push, terraform apply")
a.node("gh", "ext", 1680, 310, 210, 110, "GitHub Actions", "CI/CD", "тести, Sonar, Trivy; збірка образу")
a.node("ghcr", "ext", 1680, 480, 210, 100, "GitHub Container Registry", "ghcr.io", "образ застосунку")
a.node("or", "ext", 1680, 700, 210, 110, "OpenRouter", "LLM API (опційно)", "розбір документа моделлю")

a.edge("user", "vm", [(270, 230), (360, 230)], "HTTPS")
a.edge("user", "blob", [(155, 290), (155, 740), (360, 740)], "статика /_next/static", lpos=(155, 560))
a.edge("vm", "kv", [(740, 220), (820, 220)], "секрети")
a.edge("vm", "pg", [(560, 310), (560, 400)], "SQL · TLS · pw_app")
a.edge("vm", "blob", [(360, 290), (335, 290), (335, 700), (360, 700)], "текст\nдокумента", lpos=(335, 600))
a.edge("vm", "sb", [(740, 285), (790, 285), (790, 450), (820, 450)], "документ,\nподії домену", lpos=(790, 360))
a.edge("sb", "func", [(990, 570), (990, 660)], "тригери")
a.edge("func", "blob", [(820, 760), (740, 760)], "читає,\nвидаляє")
a.edge("func", "pg", [(820, 690), (775, 690), (775, 520), (740, 520)], "результат · pw_worker", lpos=(775, 600))
a.edge("func", "or", [(1160, 755), (1680, 755)], "HTTPS · Retry, Circuit Breaker", dashed=True)
a.edge("func", "mon", [(1160, 700), (1420, 700), (1420, 310)], "телеметрія", lpos=(1420, 520))
a.edge("sb", "mon", [(1160, 450), (1300, 450), (1300, 310)], "діагностика", lpos=(1300, 400))
a.edge("vm", "mon", [(700, 170), (700, 140), (1260, 140), (1260, 170)], "OpenTelemetry", lpos=(980, 140))
a.edge("dev", "gh", [(1785, 250), (1785, 310)], "git push")
a.edge("gh", "ghcr", [(1785, 420), (1785, 480)], "docker push")
a.edge("ghcr", "vm", [(1680, 530), (1645, 530), (1645, 118), (600, 118), (600, 170)], "docker pull", lpos=(1150, 118))
a.text(40, 1000, 1850, 110,
       "Сині — сервіси Azure, сірі — зовнішні сервіси, пунктир — межа підписки Azure. Секрети лише в Key Vault: VM читає їх своєю Managed Identity,\n"
       "Functions — через посилання Key Vault у налаштуваннях. Service Bus без SAS-ключів — лише Microsoft Entra ID. Документ розбирається асинхронно:\n"
       "вебзастосунок кладе текст у Blob і повідомлення в чергу, Function обробляє його й записує пропозицію в базу (шаблон Queue-Based Load Leveling).",
       14, color="#444")

# ================= Варіанти використання =================
u = Page("Варіанти використання", 1560, 880, "Property Workflows: діаграма варіантів використання (use case)")
u.node("mgr", "person", 40, 230, 200, 90, "Менеджер", "Actor", "")
u.node("ven", "person", 40, 640, 200, 90, "Підрядник", "Actor", "")
u.node("adm", "person", 1320, 230, 200, 90, "Адміністратор", "Actor", "")
u.node("tmr", "ext", 1320, 640, 200, 90, "Таймер", "Azure Functions", "щогодини")
u.node("sys", "boundary", 300, 80, 960, 760, "Property Workflows", "вебзастосунок на VM + фонові Azure Functions")
left = {
    "launch": (340, 150, "Запустити процес за шаблоном"),
    "parse": (340, 240, "Розібрати документ (фоновий розбір у черзі)"),
    "save": (340, 360, "Перевірити й зберегти значення документа"),
    "runs": (340, 450, "Переглянути запуски та прогрес"),
    "done": (340, 600, "Позначити задачу виконаною"),
    "notify": (340, 700, "Отримати сповіщення про подію"),
}
right = {
    "tpl": (840, 230, "Створити й редагувати шаблон"),
    "ver": (840, 320, "Зберегти версію шаблону"),
    "stale": (840, 600, "Нагадування про застряглі запуски"),
    "purge": (840, 700, "Прибрати тимчасові чернетки"),
}
for key, (x, y, title) in {**left, **right}.items():
    u.node(key, "usecase", x, y, 380, 64, title)
for k in ("launch", "parse", "save", "runs", "done", "notify"):
    u.edge("mgr", k, [(240, 275), (340, left[k][1] + 32)], plain=True)
for k in ("done", "notify"):
    u.edge("ven", k, [(240, 685), (340, left[k][1] + 32)], plain=True)
for k in ("tpl", "ver"):
    u.edge("adm", k, [(1320, 275), (1220, right[k][1] + 32)], plain=True)
u.edge("adm", "runs", [(1320, 290), (1240, 290), (1240, 482), (720, 482)], plain=True)
for k in ("stale", "purge"):
    u.edge("tmr", k, [(1320, 685), (1220, right[k][1] + 32)], plain=True)
u.edge("parse", "save", [(530, 304), (530, 360)], "«include»", lpos=(600, 332), dashed=True)


def main():
    out = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "docs/architecture/lab2")).resolve()
    if out != ROOT and ROOT not in out.parents:
        sys.exit(f"output dir outside repository: {out}")
    out.mkdir(parents=True, exist_ok=True)
    pages = [a, u]
    c4.drawio(pages, str(out / "property-workflows-azure.drawio"))
    c4.svg(a, str(out / "azure-architecture.svg"))
    c4.svg(u, str(out / "use-cases.svg"))
    print("ok", out)


if __name__ == "__main__":
    main()
