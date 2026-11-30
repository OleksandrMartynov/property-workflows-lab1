// Генератор звіту до Лаб. 1 (короткий формат: по кожному пункту завдання — що зроблено кроками й результат).
//   npm i --no-save docx@9.5.1 && node docs/report/source/build-report.mjs . docs/report/source/report-data.json docs/report/lab1-report.docx
import fs from "node:fs";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";

const [repo, dataPath, outPath] = process.argv.slice(2);
const D = JSON.parse(fs.readFileSync(dataPath, "utf8"));

const FONT = "Times New Roman";
const BODY = 28; // 14 пт
const SMALL = 24; // 12 пт — таблиці
const LINE = 300; // інтервал 1,25
const INDENT = 567; // абзацний відступ 1 см
const PAGE_W = 11906 - 2 * 1134; // A4 мінус поля по 2 см
const IMG_MAX_PX = 620;

let fig = 0;
let tab = 0;

const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size ?? BODY, bold: o.bold, italics: o.italics });

/** Текст із **жирним** і `кодом`. Порожнє значення — помилка збірки (щоб у звіт не потрапило «undefined»). */
function rich(text, size = BODY) {
  if (text === undefined || text === null || String(text).includes("undefined")) throw new Error(`empty value in report: ${text}`);
  return String(text)
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((p) => {
      if (p.startsWith("**")) return run(p.slice(2, -2), { bold: true, size });
      if (p.startsWith("`")) return new TextRun({ text: p.slice(1, -1), font: "Consolas", size: size - 4 });
      return run(p, { size });
    });
}

const P = (text) =>
  new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: INDENT }, spacing: { line: LINE, before: 0, after: 0 }, children: rich(text) });
const H1 = (text, pageBreakBefore = false) => new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore, children: [run(text, { bold: true })] });
const H2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(text, { bold: true })] });
/** Підзаголовок усередині пункту («Що зроблено», «Результат») — жирний, з абзацного відступу. */
const Label = (text) => new Paragraph({ indent: { firstLine: INDENT }, spacing: { line: LINE, before: 120 }, keepNext: true, children: [run(text, { bold: true })] });

const numberingConfigs = [
  {
    reference: "bullets",
    levels: [{ level: 0, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT + 360, hanging: 360 } } } }],
  },
];
let numRef = 0;
const steps = (items) => {
  const ref = `num${numRef++}`;
  numberingConfigs.push({
    reference: ref,
    levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT + 360, hanging: 360 } } } }],
  });
  return items.map((t) => new Paragraph({ numbering: { reference: ref, level: 0 }, alignment: AlignmentType.JUSTIFIED, spacing: { line: LINE }, children: rich(t) }));
};
const bullets = (items) =>
  items.map((t) => new Paragraph({ numbering: { reference: "bullets", level: 0 }, alignment: AlignmentType.JUSTIFIED, spacing: { line: LINE }, children: rich(t) }));

function figure(rel, caption) {
  const file = path.join(repo, rel);
  if (!fs.existsSync(file)) throw new Error(`missing figure: ${rel}`);
  const data = fs.readFileSync(file);
  const w = data.readUInt32BE(16);
  const h = data.readUInt32BE(20);
  let width = IMG_MAX_PX;
  let height = Math.round((h / w) * width);
  if (height > 820) {
    width = Math.round((820 / height) * width);
    height = 820;
  }
  fig += 1;
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 120, line: 240 },
      children: [new ImageRun({ type: "png", data, transformation: { width, height }, altText: { title: caption, description: caption, name: path.basename(rel) } })],
    }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120, line: LINE }, children: [run(`Рисунок ${fig} – ${caption}`)] }),
  ];
}

const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
function table(caption, rows, widths) {
  tab += 1;
  const cols = widths.map((f) => Math.round(f * PAGE_W));
  cols[cols.length - 1] = PAGE_W - cols.slice(0, -1).reduce((s, x) => s + x, 0);
  return [
    new Paragraph({ keepNext: true, spacing: { before: 120, after: 60, line: LINE }, children: [run(`Таблиця ${tab} – ${caption}`)] }),
    new Table({
      width: { size: PAGE_W, type: WidthType.DXA },
      columnWidths: cols,
      rows: rows.map(
        (r, ri) =>
          new TableRow({
            tableHeader: ri === 0,
            cantSplit: true,
            children: r.map(
              (c, ci) =>
                new TableCell({
                  borders: { top: border, bottom: border, left: border, right: border },
                  width: { size: cols[ci], type: WidthType.DXA },
                  verticalAlign: VerticalAlign.CENTER,
                  shading: ri === 0 ? { fill: "E7E6E6", type: ShadingType.CLEAR, color: "auto" } : undefined,
                  margins: { top: 40, bottom: 40, left: 80, right: 80 },
                  children: [
                    new Paragraph({
                      alignment: ci === 0 ? AlignmentType.LEFT : AlignmentType.CENTER,
                      spacing: { line: 240 },
                      children: ri === 0 ? [run(String(c), { size: SMALL, bold: true })] : rich(c, SMALL),
                    }),
                  ],
                }),
            ),
          }),
      ),
    }),
    new Paragraph({ children: [] }),
  ];
}

// ── Титульний аркуш ─────────────────────────────────────────────────────────────────────────────────────────────
const center = (text, o = {}) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: LINE, before: o.before ?? 0 }, children: [run(text, o)] });
const right = (text, o = {}) => new Paragraph({ indent: { left: 5200 }, spacing: { line: LINE, before: o.before ?? 0 }, children: [run(text, o)] });
const title = [
  center("МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ"),
  center("НАЦІОНАЛЬНИЙ УНІВЕРСИТЕТ «ЛЬВІВСЬКА ПОЛІТЕХНІКА»", { bold: true }),
  center("Кафедра програмного забезпечення"),
  center("ЗВІТ", { bold: true, before: 3000, size: 32 }),
  center("до лабораторної роботи №1"),
  center("з дисципліни «Аналіз продуктивності та оптимізація програмного забезпечення»"),
  center("на тему: «Аналіз та інтеграція інструментів для аналізу коду»", { before: 240 }),
  right("Виконав:", { bold: true, before: 2400 }),
  right(`студент групи ${D.student.group}`),
  right(D.student.name),
  right("Прийняв:", { bold: true, before: 360 }),
  right(D.teacher),
  center(`Львів – ${D.year}`, { before: 2200 }),
];

// ── Зміст роботи ────────────────────────────────────────────────────────────────────────────────────────────────
const body = [
  H1("Тема", true),
  P("Аналіз та інтеграція інструментів для аналізу коду."),
  H1("Мета роботи"),
  P(
    "Ознайомитися з інструментами аналізу та забезпечення якості програмного забезпечення, інтегрувати контроль якості коду, профілювання, метрики й перевірку безпеки в процес розробки та автоматизувати їх у CI/CD; побудувати архітектурну діаграму застосунку.",
  ),
  H1("Постановка завдання"),
  ...steps([
    "Взяти наявний проєкт.",
    "Провести базовий аналіз продуктивності (CPU, I/O, memory).",
    "Додати логування та трейсинг.",
    "Налаштувати профілювання.",
    "Інтегрувати інструмент аналізу коду (SonarCloud).",
    "Створити файл .editorconfig.",
    "Виконати сканування вразливостей Trivy.",
    "Додати базові метрики (Prometheus).",
    "Налаштувати CI у GitHub Actions: збірка, тести, Sonar, Trivy.",
    "Розробити архітектурну діаграму за C4 Model з місцями збору метрик і логів.",
    "Підготувати звіт.",
  ]),

  H1("Отримані результати", true),

  H2("1. Проєкт"),
  P(
    "Я взяв власний проєкт **Property Workflows** — вебзастосунок для агенції з управління нерухомістю: шаблони процесів із задачами, запуски процесу для конкретного випадку, виконавці, ролі admin / manager / vendor і розбір документа (лист мешканця чи кошторис) на значення. Стек: Next.js 16, React 19, TypeScript, PostgreSQL з політиками RLS.",
  ),
  Label("Що зроблено"),
  ...steps([
    "Замінив хмарний Supabase на **PGlite** (PostgreSQL у WebAssembly всередині процесу Node.js), щоб застосунок запускався локально без хмари; SQL-міграції з RLS лишилися ті самі.",
    "Замінив вхід через Supabase Auth на локальний (паролі scrypt + підписаний cookie сесії), а виклик LLM — на детерміновану заглушку з тією самою схемою відповіді.",
    "Додав власний сервер `server.mjs`, через який проходить кожен HTTP-запит (для метрик і профілювання).",
    `Виклав код у публічний репозиторій GitHub: ${D.repoUrl}.`,
  ]),

  H2("2. Аналіз продуктивності (CPU, I/O, memory)"),
  Label("Що зроблено"),
  ...steps([
    "Написав навантажувальний тест на autocannon (`scripts/load-test.mjs`): 6 сценаріїв (головна, список запусків, сторінка запуску, шаблони, health, metrics), по 15 с і 10 паралельних з'єднань.",
    "Написав семплер (`scripts/sample-metrics.mjs`), який раз на секунду знімає CPU, пам'ять (RSS, heap, WASM), затримку event loop, GC, час запитів до бази та обсяг читання/запису.",
    "Запустив усе разом скриптом `scripts/perf-run.sh` на базі з 1000 запусків і побудував графіки.",
    "Помітив аномалію: сторінки `/` і `/runs` обробляли лише 1,9 запиту/с з медіаною ≈4 с, а event loop блокувався до 1,1 с.",
    "Через `EXPLAIN` знайшов причину: RLS-політика викликала функцію перевірки прав `can_see_run(id)` для кожного рядка таблиці.",
    "Переписав політику міграцією: множина видимих запусків рахується один раз на запит, додав індекс. Права доступу не змінились (усі тести бази пройшли).",
    "Повторив вимірювання.",
  ]),
  Label("Результат"),
  ...table(
    "Пропускна здатність і медіанна затримка до та після оптимізації",
    [
      ["Сторінка", "До: запитів/с", "До: медіана, мс", "Після: запитів/с", "Після: медіана, мс"],
      ["`/`", "1,9", "4016", "36,7", "266"],
      ["`/runs`", "1,9", "3690", "34,5", "278"],
      ["`/runs/[id]`", "14,8", "604", "60,2", "161"],
      ["`/templates`", "15,7", "610", "86,9", "111"],
    ],
    [0.24, 0.19, 0.19, 0.19, 0.19],
  ),
  ...figure("docs/perf/load-before-after.png", "Пропускна здатність і затримка сторінок до та після оптимізації"),
  P(
    "**CPU**: процес завантажує одне ядро повністю (≈105%) — Node.js і база працюють в одному потоці; після оптимізації те саме ядро обробляє в 5–19 разів більше запитів. **Memory**: RSS ≈0,9–1,0 ГБ, з них ≈210 МБ — пам'ять бази в WebAssembly, heap ≈120–130 МБ. **I/O**: запис на диск мізерний (≈0,5 КБ/с) — головне вузьке місце не I/O, а виконання SQL у головному потоці.",
  ),
  P(
    "Додатково я провів 13-хвилинний тест на витоки пам'яті (`scripts/soak-test.sh`) зі знімками купи V8 після першого й останнього циклу навантаження: купа зросла лише на 0,74 МБ (скомпільований код), **витоку пам'яті немає**.",
  ),
  P(
    "Також перевірив клієнтську частину інструментом **Lighthouse**: усі сторінки отримали 95–100 балів, крім сторінки входу (62 бали, блокування браузера 1,8 с). Причина — перевірка підтримки WebGL створювала зайвий графічний контекст. Я замінив її на легку перевірку, і сторінка отримала 99 балів.",
  ),
  ...figure("docs/perf/lighthouse-login.png", "Lighthouse для сторінки входу до та після виправлення"),

  H2("3. Логування та трейсинг"),
  Label("Що зроблено"),
  ...steps([
    "Зробив структурований журнал (`src/lib/log.ts`): одна подія — один рядок JSON, лише дозволені поля (без персональних даних), до кожного рядка додається `traceId`.",
    "Підключив OpenTelemetry SDK і експорт трейсів у **Jaeger**.",
    "Додав власні span-и для запитів до бази, входу та розбору документа (`db.select runs`, `auth.authenticate`, `ai.propose_draft`).",
    "Підняв Jaeger у `docker-compose.yml` і переглянув трейси під навантаженням.",
  ]),
  Label("Результат"),
  P("У Jaeger видно повний шлях запиту: обробка HTTP → рендеринг сторінки → кожен запит до бази з його тривалістю (рис. " + (fig + 1) + ")."),
  ...figure("docs/observability/jaeger-trace-runs.png", "Jaeger: дерево span-ів одного запиту GET /runs"),

  H2("4. Профілювання"),
  Label("Що зроблено"),
  ...steps([
    "Додав команди `npm run profile:cpu` і `profile:heap` (вбудований профайлер V8: `node --cpu-prof`, `--heap-prof`).",
    "Написав скрипт `scripts/cpuprofile-summary.mjs`, який рахує час CPU за шарами (база, Next.js/React, GC, код застосунку).",
    "Зняв профілі до та після оптимізації.",
    "Додатково запустив **clinic.js** (Doctor і Flame) — профайлер, згаданий у методичці.",
  ]),
  Label("Результат"),
  P(
    "До оптимізації 69% часу CPU займала база (перевірка прав для кожного рядка), після — 49%. clinic.js Doctor показав затримку event loop до ≈450 мс до оптимізації і не більше 80 мс після.",
  ),
  ...figure("docs/perf/clinic/clinic-doctor-before.png", "clinic.js Doctor до оптимізації: затримка event loop до ≈450 мс"),

  H2("5. Аналіз коду (SonarCloud)"),
  Label("Що зроблено"),
  ...steps([
    "Створив проєкт у SonarCloud, підключив репозиторій GitHub і вимкнув автоматичний аналіз (аналіз виконує CI).",
    "Створив токен і додав його в GitHub як секрет `SONAR_TOKEN`.",
    "Додав файл `sonar-project.properties` (джерела, тести, звіт покриття) і крок сканування в CI.",
    "Виправив знайдені проблеми й перезапустив аналіз.",
  ]),
  Label("Результат"),
  P(
    "Перший аналіз знайшов 3 помилки (сортування без функції порівняння, необроблений проміс, порівняння дробових чисел) і 14 зауважень безпеки у службових скриптах (шлях або адреса з аргументів командного рядка без перевірки). Я виправив усі: тепер **0 помилок, 0 вразливостей, усі рейтинги A, Quality Gate пройдено**, дублювання коду — 0,2%, покриття тестами — 67%.",
  ),
  ...figure("docs/observability/sonarcloud-summary.png", "SonarCloud: підсумок аналізу гілки main"),

  H2("6. Файл .editorconfig"),
  P(
    "Створив `.editorconfig` з єдиними правилами для всіх редакторів: кодування UTF-8, кінці рядків LF, відступ 2 пробіли, перенос рядка в кінці файлу, видалення пробілів у кінці рядків, максимальна довжина рядка 160 символів; окремі правила для Markdown і бінарних файлів.",
  ),

  H2("7. Сканування вразливостей (Trivy)"),
  Label("Що зроблено"),
  ...steps([
    "Додав конфігурацію `trivy.yaml` (рівні CRITICAL/HIGH/MEDIUM, пошук вразливостей, секретів і помилок конфігурації).",
    "Додав у CI сканування файлів проєкту та Docker-образу і «ворота»: збірка падає, якщо є критична вразливість з доступним виправленням.",
    "Проаналізував звіт і виправив знайдене.",
  ]),
  Label("Результат"),
  P(
    "Залежності проєкту, секрети й Dockerfile — без зауважень. У Docker-образі Trivy знайшов 29 вразливостей (10 HIGH) — усі в менеджері пакетів npm, який іде в базовому образі Node.js, але в роботі застосунку не потрібен. Я прибрав npm з фінального образу — повторне сканування показало **0 вразливостей**. Окремо `npm audit` показував 7 вразливостей середнього рівня — після оновлення залежностей їх 0.",
  ),

  H2("8. Метрики (Prometheus, Grafana)"),
  Label("Що зроблено"),
  ...steps([
    "Додав ендпоінт `/metrics` з метриками: кількість і тривалість HTTP-запитів за маршрутами, запити до бази, бізнес-події (запуск процесу, завершення задачі, вхід), CPU, пам'ять, затримка event loop, GC.",
    "Підняв у `docker-compose.yml` **Prometheus** (збір кожні 5 с, правила алертів) і **Grafana** з дашбордом на 15 панелей.",
    "Перевірив дашборд під навантаженням.",
  ]),
  ...figure("docs/observability/grafana-dashboard.png", "Дашборд Grafana під навантаженням"),

  H2("9. CI у GitHub Actions"),
  Label("Що зроблено"),
  P("Налаштував workflow `.github/workflows/ci.yml`, який запускається на кожен коміт і pull request:"),
  ...bullets([
    "встановлення залежностей і збірка проєкту;",
    "перевірка стилю (ESLint) і типів (TypeScript);",
    "519 тестів із покриттям;",
    "smoke-тест і коротке навантаження запущеного сервера;",
    "аналіз коду SonarCloud;",
    "сканування Trivy (файли проєкту й Docker-образ).",
  ]),
  P(
    "Окремий workflow `observability.yml` піднімає Prometheus, Grafana і Jaeger під навантаженням і зберігає знімки дашбордів. Гілку `main` захищено: злиття можливе лише через pull request і лише за зелених перевірок збірки, Trivy та Quality Gate SonarCloud.",
  ),
  ...figure("docs/architecture/ci-pipeline.png", "Схема CI-процесу"),

  H2("10. Архітектурна діаграма (C4 Model)"),
  P(
    "У draw.io я побудував дві діаграми C4: рівень 1 (контекст — користувачі й зовнішні системи) і рівень 2 (контейнери застосунку). На діаграмі контейнерів позначками M, T і L показано, де збираються метрики, трейси й журнали і куди вони передаються (Prometheus, Jaeger, журнали Docker).",
  ),
  ...figure("docs/architecture/c4-context.png", "C4, рівень 1 — контекст системи"),
  ...figure("docs/architecture/c4-container.png", "C4, рівень 2 — контейнери й точки збору метрик (M), трейсів (T) і журналів (L)"),

  H2("11. Застосовані інструменти"),
  P(
    "autocannon, власний семплер метрик процесу, профайлер V8, clinic.js, Lighthouse, OpenTelemetry, Jaeger, Prometheus, Grafana, SonarCloud, ESLint, EditorConfig, Trivy, npm audit, Dependabot, GitHub Actions, Docker Compose, draw.io.",
  ),

  H1("Виявлені проблеми"),
  ...bullets([
    "Перевірка прав доступу для кожного рядка в базі блокувала сервер — виправлено, пропускна здатність зросла в 5–19 разів.",
    "Застосунок і вбудована база працюють в одному потоці — під навантаженням це стеля продуктивності.",
    "Зайва перевірка WebGL блокувала браузер на сторінці входу на 0,75 с — виправлено.",
    "29 вразливостей у Docker-образі через npm у базовому образі — виправлено.",
    "3 помилки й 14 зауважень безпеки за даними SonarCloud — виправлено.",
  ]),

  H1("Рекомендації щодо покращення"),
  ...bullets([
    "Винести базу даних в окремий сервер PostgreSQL, щоб SQL не виконувався в головному потоці застосунку.",
    "Додати в навантажувальний тест сценарії запису і поріг затримки як умову проходження CI.",
    "Додати Lighthouse у CI з бюджетом продуктивності.",
    "Підняти покриття тестами до 80% і розібрати 31 зауваження SonarCloud щодо доступності інтерфейсу.",
    "Налаштувати доставку алертів (Alertmanager → пошта чи месенджер).",
  ]),

  H1("Висновки"),
  P(
    "У ході роботи я інтегрував у власний проєкт інструменти аналізу продуктивності, логування, трейсингу, профілювання, метрик, аналізу коду та безпеки і автоматизував їх у GitHub Actions. Аналіз продуктивності дав практичний результат: знайдено й виправлено перевірку прав для кожного рядка, що прискорило ключові сторінки в 5–19 разів (з ≈4 с до ≈0,27 с). Lighthouse виявив і допоміг виправити блокування браузера на сторінці входу (62 → 99 балів), тест на витоки підтвердив стабільність пам'яті.",
  ),
  P(
    "SonarCloud і Trivy знайшли помилки й вразливості, які я виправив: зараз проєкт має 0 помилок і 0 вразливостей, усі рейтинги якості A, Docker-образ без відомих вразливостей. CI перевіряє кожну зміну автоматично, а захист гілки main не дає злити код без зелених перевірок.",
  ),

  H1("Список використаних джерел"),
  ...steps([
    "CI/CD explained. GitHub Resources. URL: https://github.com/resources/articles/devops/ci-cd",
    "SonarQube Cloud documentation. URL: https://docs.sonarsource.com/sonarqube-cloud/",
    "The C4 model for visualising software architecture. URL: https://c4model.com/",
    "OpenTelemetry JavaScript documentation. URL: https://opentelemetry.io/docs/languages/js/",
    "Prometheus documentation. URL: https://prometheus.io/docs/",
    "Trivy documentation. URL: https://trivy.dev/",
  ]),
];

const doc = new Document({
  creator: D.student.name,
  title: "Звіт до лабораторної роботи №1",
  styles: {
    default: { document: { run: { font: FONT, size: BODY }, paragraph: { spacing: { line: LINE, before: 0, after: 0 } } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: BODY, bold: true }, paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 120, line: LINE }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: BODY, bold: true }, paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 120, line: LINE }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: { config: numberingConfigs },
  sections: [
    {
      properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } }, titlePage: true },
      footers: {
        first: new Footer({ children: [new Paragraph({ children: [] })] }),
        default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: BODY })] })] }),
      },
      children: [...title, ...body],
    },
  ],
});

const buffer = await Packer.toBuffer(doc);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, buffer);
console.log(`written ${outPath} (${(buffer.length / 1024).toFixed(0)} KB), figures: ${fig}, tables: ${tab}`);
