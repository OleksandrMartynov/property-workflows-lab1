// Генератор звіту до Лаб. 1. Використання: node build.js <repo-root> <data.json> <out.docx>
import fs from "node:fs";
import path from "node:path";
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Footer, PageNumber, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, ImageRun, LevelFormat, VerticalAlign,
} from "docx";

const [repo, dataPath, outPath] = process.argv.slice(2);
const D = JSON.parse(fs.readFileSync(dataPath, "utf8"));

const FONT = "Times New Roman";
const BODY = 28; // 14 pt
const SMALL = 24; // 12 pt для таблиць
const LINE = 300; // 1,25
const INDENT = 567; // 1 см
const PAGE_W = 11906 - 2 * 1134; // A4 мінус поля 2 см = 9638 dxa
const IMG_MAX_PX = 640; // ≈ 17 см

let fig = 0;
let tab = 0;
const nextTab = () => tab + 1;

const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size ?? BODY, bold: o.bold, italics: o.italics });

/** Рядок із **жирними** фрагментами і `кодом` (Consolas). */
function rich(text, size = BODY) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean);
  return parts.map((p) => {
    if (p.startsWith("**")) return run(p.slice(2, -2), { bold: true, size });
    if (p.startsWith("`")) return new TextRun({ text: p.slice(1, -1), font: "Consolas", size: size - 4 });
    return run(p, { size });
  });
}

const P = (text) =>
  new Paragraph({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: INDENT }, spacing: { line: LINE, before: 0, after: 0 }, children: rich(text) });

const H1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [run(text, { bold: true })] });
const H2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(text, { bold: true })] });

let numRef = 0;
const numbered = (items) => {
  const ref = `num${numRef++}`;
  numberingConfigs.push({
    reference: ref,
    levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT + 360, hanging: 360 } } } }],
  });
  return items.map(
    (t) => new Paragraph({ numbering: { reference: ref, level: 0 }, alignment: AlignmentType.JUSTIFIED, spacing: { line: LINE }, children: rich(t) }),
  );
};
const numberingConfigs = [
  {
    reference: "bullets",
    levels: [{ level: 0, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: INDENT + 360, hanging: 360 } } } }],
  },
];

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), data: b };
}

/** Рисунок із підписом; якщо файлу немає — пропускаємо (і пишемо в консоль). */
function figure(rel, caption, maxPx = IMG_MAX_PX) {
  const file = path.join(repo, rel);
  if (!fs.existsSync(file)) {
    console.warn(`missing figure: ${rel}`);
    return [];
  }
  const { w, h, data } = pngSize(file);
  let width = maxPx;
  let height = Math.round((h / w) * width);
  const maxH = 860; // не більше ~22 см заввишки
  if (height > maxH) {
    width = Math.round((maxH / height) * width);
    height = maxH;
  }
  fig += 1;
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 120, after: 0, line: 240 },
      children: [new ImageRun({ type: "png", data, transformation: { width, height }, altText: { title: caption, description: caption, name: path.basename(rel) } })],
    }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 120, line: LINE }, children: [run(`Рисунок ${fig} – ${caption}`)] }),
  ];
}
const nextFig = () => fig + 1;

const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
const borders = { top: border, bottom: border, left: border, right: border };

/** Таблиця: rows[0] — заголовок. widths у частках, сума = 1. */
function table(caption, rows, widths, { align } = {}) {
  tab += 1;
  const cols = widths.map((f, i) => (i === widths.length - 1 ? PAGE_W - widths.slice(0, -1).reduce((s, x) => s + Math.round(x * PAGE_W), 0) : Math.round(f * PAGE_W)));
  const t = new Table({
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
                borders,
                width: { size: cols[ci], type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                shading: ri === 0 ? { fill: "E7E6E6", type: ShadingType.CLEAR, color: "auto" } : undefined,
                margins: { top: 40, bottom: 40, left: 80, right: 80 },
                children: [
                  new Paragraph({
                    alignment: ri === 0 ? AlignmentType.CENTER : (align?.[ci] ?? AlignmentType.LEFT),
                    spacing: { line: 240 },
                    children: ri === 0 ? [run(String(c), { size: SMALL, bold: true })] : rich(String(c), SMALL),
                  }),
                ],
              }),
          ),
        }),
    ),
  });
  return [
    new Paragraph({ keepNext: true, spacing: { before: 120, after: 60, line: LINE }, children: [run(`Таблиця ${tab} – ${caption}`)] }),
    t,
    new Paragraph({ spacing: { after: 0 }, children: [] }),
  ];
}
const R = AlignmentType.RIGHT;
const uk = (x, d = 1) => x.toFixed(d).replace(".", ",");

// ---------- Титульний аркуш ----------
const center = (text, o = {}) =>
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: LINE, before: o.before ?? 0 }, children: [run(text, o)] });
const rightBlock = (text, o = {}) =>
  new Paragraph({ indent: { left: 5200 }, spacing: { line: LINE, before: o.before ?? 0 }, children: [run(text, o)] });

const title = [
  center("МІНІСТЕРСТВО ОСВІТИ І НАУКИ УКРАЇНИ"),
  center("НАЦІОНАЛЬНИЙ УНІВЕРСИТЕТ «ЛЬВІВСЬКА ПОЛІТЕХНІКА»", { bold: true }),
  center("Кафедра програмного забезпечення"),
  center("ЗВІТ", { bold: true, before: 3000, size: 32 }),
  center("до лабораторної роботи №1"),
  center("з дисципліни «Аналіз продуктивності та оптимізація програмного забезпечення»"),
  center("на тему: «Аналіз та інтеграція інструментів для аналізу коду»", { before: 240 }),
  rightBlock("Виконав:", { bold: true, before: 2400 }),
  rightBlock(`студент групи ${D.student.group}`),
  rightBlock(D.student.name),
  rightBlock("Прийняв:", { bold: true, before: 360 }),
  rightBlock(D.teacher),
  center(`Львів – ${D.year}`, { before: 2200 }),
];

// ---------- Основна частина ----------
const L = D.load;
const loadRows = [["Сценарій", "До: RPS", "До: p50 / p99, мс", "Після: RPS", "Після: p50 / p99, мс", "Приріст RPS"]].concat(
  L.map((r) => [
    `\`${r.path}\``,
    uk(r.before.rps),
    `${r.before.p50} / ${r.before.p99}`,
    uk(r.after.rps),
    `${r.after.p50} / ${r.after.p99}`,
    `×${uk(r.after.rps / r.before.rps)}`,
  ]),
);
const resRows = [["Показник (середнє / максимум за активні секунди)", "До", "Після"]].concat(D.resources.map((r) => [r.name, r.before, r.after]));
const cpuRows = [["Шар коду", "До, % самочасу", "Після, % самочасу"]].concat(D.cpuLayers.map((r) => [r[0], uk(r[1]), uk(r[2])]));
const T = D.trivy;

const body = [
  new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [run("Тема", { bold: true })] }),
  P("Аналіз та інтеграція інструментів для аналізу коду."),
  H1("Мета роботи"),
  P(
    "Ознайомитися з інструментами та підходами до аналізу та забезпечення якості програмного забезпечення. Навчитися інтегрувати інструменти контролю якості коду, профілювання, метрик та безпеки у процес розробки для автоматизації процесів. Відслідковувати стан системи в конкретному середовищі. Закріпити навички роботи з CI/CD (GitHub Actions) та створення архітектурних діаграм для відображення структури й процесів застосунку.",
  ),
  H1("Постановка завдання"),
  ...numbered([
    "Взяти наявний проєкт (з попередніх курсів або власний).",
    "Провести базовий аналіз продуктивності застосунку (CPU, I/O, memory).",
    "Додати логування та трейсинг (у т. ч. розподілений, якщо архітектура це передбачає).",
    "Налаштувати профілювання виконання застосунку.",
    "Інтегрувати один з інструментів аналізу коду (SonarQube / SonarCloud / SonarAnalyzer).",
    "Створити файл .editorconfig для уніфікації стилю коду.",
    "Виконати сканування вразливостей за допомогою Trivy.",
    "Додати базові метрики (Prometheus або аналог).",
    "Налаштувати CI-процес у GitHub Actions або GitLab CI, який виконує збірку проєкту, запуск тестів, аналіз коду (Sonar) і перевірку вразливостей (Trivy).",
    "Розробити архітектурну або компонентну діаграму за шаблоном C4 Model, що показує основні частини застосунку та місця збору метрик і логів.",
    "Підготувати звіт: застосовані інструменти, отримані результати, виявлені проблеми, рекомендації щодо покращення.",
  ]),

  H1("Отримані результати"),
  H2("1. Об’єкт дослідження"),
  P(
    "Для роботи взято власний проєкт **Property Workflows** – внутрішній інструмент агенції з управління нерухомістю: шаблони процесів (секції із задачами) та їхні версії, запуски процесу для конкретного випадку, призначення задач виконавцям, ролі admin / manager / vendor, розбір документа (лист мешканця чи кошторис) на значення для запуску. Стек: Next.js 16 (App Router, React Server Components, Server Actions), React 19, TypeScript, PostgreSQL з політиками RLS і SQL-функціями.",
  ),
  P(
    "Щоб лабораторну можна було відтворити локально без хмарних сервісів, хмарний Supabase замінено на **PGlite** – Postgres, скомпільований у WebAssembly, що працює всередині процесу Node.js. Ті самі SQL-міграції з RLS виконуються без змін; вхід реалізовано локально (паролі scrypt, підписаний HMAC cookie сесії), виклик LLM – детермінованою заглушкою з тією самою схемою відповіді. Застосунок запускається власним сервером `server.mjs`, який віддає також `/metrics`.",
  ),
  P(`Репозиторій: ${D.repoUrl}.`),

  H2("2. Аналіз продуктивності (CPU, I/O, memory)"),
  P(
    "Методика. Скрипт `scripts/perf-run.sh` запускає продакшн-збірку з базою на 1000 запусків, а потім послідовно навантажує шість сценаріїв інструментом autocannon (`scripts/load-test.mjs`): 15 с на сценарій, 10 паралельних з’єднань, користувач – менеджер (RLS обмежує видимі йому запуски). Паралельно `scripts/sample-metrics.mjs` раз на секунду знімає метрики процесу з `/metrics` і `/proc/<pid>` (CPU, RSS, heap, пам’ять WASM, затримка event loop, GC, кількість і час запитів до БД, очікування в черзі до БД, байти читання/запису). Вимірювання виконано двічі – до та після оптимізації.",
  ),
  P(
    "Результат першого прогону (таблиця 1, «До») показав аномалію: сторінки `/` та `/runs` обробляли лише 1,9 запиту/с з медіанною затримкою близько 4 с, а p99-затримка event loop сягала 1,1 с. Метрика `db_lock_wait_seconds` показала, що 59% часу запиту до бази – це очікування в черзі до єдиного з’єднання PGlite. Аналіз плану запиту (`EXPLAIN`) виявив причину: RLS-політики таблиць `runs` і `run_tasks` викликали функцію `private.can_see_run(id)` **для кожного рядка** (`Seq Scan … Filter: can_see_run(id)`, ≈146 мс на запит). Оскільки PGlite виконує SQL у головному потоці Node.js, повільний запит блокував увесь сервер.",
  ),
  P(
    "Виправлення – міграція `20261129120000_rls_set_based_run_visibility.sql`: множина видимих запусків обчислюється один раз на запит (`id in (select private.visible_run_ids())`, hashed SubPlan), додано індекс `runs (created_at desc, id)`. Семантику прав підтвердили ті самі тести бази даних.",
  ),
  ...table("Пропускна здатність і затримки до та після оптимізації (15 с, 10 з’єднань, 1000 запусків)", loadRows, [0.2, 0.12, 0.2, 0.12, 0.2, 0.16], { align: [undefined, R, R, R, R, R] }),
  ...figure("docs/perf/load-before-after.png", "Пропускна здатність і затримка сторінок до та після оптимізації"),
  ...table("Ресурси процесу під навантаженням", resRows, [0.56, 0.22, 0.22], { align: [undefined, R, R] }),
  ...figure("docs/perf/resources-timeseries.png", "CPU, пам’ять і затримка event loop під навантаженням (до / після)"),
  P(
    `Висновки з аналізу ресурсів. **CPU**: в обох прогонах процес завантажує одне ядро повністю (≈105–107%) – Node.js і PGlite працюють в одному потоці, тож це стеля для поточної архітектури; після оптимізації те саме ядро виконує в 5–18 разів більше корисної роботи, а піки зникли. **Memory**: RSS ≈ 0,9–1,0 ГБ, з них ≈ 210–220 МБ – пам’ять WASM-екземпляра Postgres (external), V8 heap – у середньому 120–130 МБ, витоків не виявлено (heap повертається до базового рівня після GC). **I/O**: запис на диск мізерний (0,5 кБ/с у середньому) – база працює з даними в пам’яті й скидає їх рідко; зростання загального обсягу читання/запису процесу (≈0,9 → 6,1 МБ/с) пояснюється мережею – сервер віддає в кілька разів більше відповідей. Головне вузьке місце – не I/O, а синхронне виконання SQL у головному потоці.`,
  ),

  H2("2.1. Тривалий (soak) тест і пошук витоків пам’яті"),
  P(
    "Короткі прогони по 15 с не показують витоків, тому додано скрипт `scripts/soak-test.sh`: сервер запускається з `--heapsnapshot-signal`, отримує 4 цикли змішаного навантаження (`/`, `/runs`, `/runs/[id]`, `/templates` по 45 с, разом ≈13 хв), раз на секунду знімаються метрики, а після першого й останнього циклу – знімки купи V8. Скрипт `scripts/heap-diff.mjs` порівнює знімки за типами й конструкторами об’єктів. Вимірювання на MacBook Air (Apple M5, 16 ГБ), Node.js 22.",
  ),
  ...figure("docs/perf/soak-memory.png", "Soak-тест: RSS, пам’ять WASM, V8 heap, RPS і затримка event loop протягом 13 хв"),
  ...table("Порівняння знімків купи після 1-го та 4-го циклу", D.soak.heap, [0.46, 0.18, 0.18, 0.18], { align: [undefined, R, R, R] }),
  P(
    "**Витоку пам’яті немає**: між знімками купа зросла на 0,74 МБ, і майже весь приріст – скомпільований JIT-код (оптимізація гарячих функцій), а не дані; кількість об’єктів практично не змінилась, середній heap used стабільний, RSS після прогріву лише зменшується. Водночас вимірювання показало два ефекти, які важливо не сплутати з проблемами застосунку (таблиця " + nextTab() + "). Після знімка купи V8 продовжує відстежувати ідентифікатори об’єктів, тому час GC зріс з ≈20 до ≈95–170 мс/с, а пропускна здатність упала на 25–30%; контрольний прогін без проміжного знімка цього не має. Поступове зниження RPS на 15–18% за 10 хв є в обох прогонах при стабільних пам’яті й GC – найімовірніше, це тротлінг ноутбука з пасивним охолодженням під тривалим навантаженням.",
  ),
  ...table("Пропускна здатність за циклами soak-тесту", D.soak.table, [0.1, 0.48, 0.42]),

  H2("2.2. Продуктивність клієнтської частини (Lighthouse, бандл)"),
  P(
    "Серверні метрики не показують, що відбувається в браузері, тому додано **Lighthouse** (`scripts/lighthouse.sh`): сторінка входу й сторінки менеджера (з підписаною cookie сесії) у двох профілях – Desktop і Mobile (тротлінг CPU ×4 і мережі 4G). Оцінюються Performance, Accessibility, Best Practices і Core Web Vitals: FCP, LCP, Total Blocking Time (TBT), CLS. Розміри клієнтських JS-чанків рахує `scripts/bundle-report.mjs` (у Turbopack класичний `@next/bundle-analyzer` недоступний).",
  ),
  ...table("Результати Lighthouse до та після виправлення сторінки входу", D.lighthouse.table, [0.25, 0.07, 0.07, 0.07, 0.1, 0.1, 0.1, 0.08, 0.16], { align: [undefined, R, R, R, R, R, R, R, R] }),
  P(
    "Усі сторінки застосунку отримали 95–100 балів і 100 за доступністю, окрім сторінки входу: **Desktop – 62 бали, TBT 1771 мс**. Там є декоративна 3D-сцена на three.js – найбільший чанк бандла (таблиця " + nextTab() + "), але її бібліотека завантажується ліниво (`next/dynamic`) і виконується лише ≈190 мс. CPU-профіль сторінки (Chrome DevTools Protocol) вказав на інше: 755 мс власного часу займала функція `hasWebGL2()`, яка для перевірки підтримки створювала пробний WebGL2-контекст і одразу його знищувала, причому в той момент, коли шейдер тла сторінки ще компілювався на GPU. Перевірку замінено на `typeof WebGL2RenderingContext`, а щоб не втратити захист від GPU з чорного списку, сцену загорнуто в error boundary, який у разі помилки створення контексту показує звичайну картку (перевірено підміною `getContext`).",
  ),
  ...table("Найбільші клієнтські JS-чанки", D.lighthouse.bundle, [0.25, 0.15, 0.13, 0.47], { align: [undefined, R, R] }),
  ...figure("docs/perf/lighthouse-login.png", "Lighthouse для сторінки входу до та після виправлення"),
  P(
    "Результат: Desktop 62 → 99 балів, TBT 1771 → 0 мс, LCP 1,10 → 0,90 с; Mobile 84 → 97 балів, TBT 433 → 8 мс (на вузькому екрані сцени немає, але пробний контекст створювався й там). Вага сторінки не змінилась – змінився лише момент і спосіб роботи головного потоку.",
  ),

  H2("3. Логування та трейсинг"),
  P(
    "**Логування.** Модуль `src/lib/log.ts` пише структуровані журнали – один рядок JSON на подію (`run.launched`, `llm.call`, `auth.login_failed`, `server.error`, `health.db_down`). Записуються лише поля з білого списку (без персональних даних і секретів), до кожного рядка додаються `traceId` і `spanId` активного span-а, що дозволяє перейти від журналу до трейсу. У Docker журнали йдуть у stdout і читаються через `docker compose logs`.",
  ),
  P(
    "**Трейсинг.** Підключено OpenTelemetry SDK (`src/instrumentation.ts`, `src/instrumentation.node.ts`) з експортом OTLP/HTTP у **Jaeger**. Next.js сам створює span-и запиту й рендерингу (`GET /runs`, `render route`), а модуль `src/lib/observability/tracing.ts` додає власні: `db.select runs`, `db.rpc launch_run`, `ai.propose_draft`, `auth.authenticate` з атрибутами `db.operation`, `db.lock_wait_ms` тощо. Без Docker трейси можна перехопити локальним приймачем `npm run otlp:capture` і вивести дерево трейсу в консоль. Застосунок є одним процесом, тому трейс показує шлях запиту через внутрішні компоненти (HTTP → рендеринг → сесія → база), а контекст передається стандартним заголовком W3C `traceparent`, тобто готовий до розподіленого сценарію.",
  ),
  ...figure("docs/observability/jaeger-search.png", "Jaeger: трейси операції GET /runs сервісу property-workflows під навантаженням"),
  ...figure("docs/observability/jaeger-trace-runs.png", "Jaeger: дерево span-ів одного запиту GET /runs"),

  H2("4. Профілювання"),
  P(
    "Налаштовано профілювання вбудованими засобами V8: `npm run profile:cpu` (`node --cpu-prof`), `npm run profile:heap` (`node --heap-prof`), `npm run profile:inspect` (Chrome DevTools). Скрипт `scripts/cpuprofile-summary.mjs` розбирає `.cpuprofile` і рахує самочас за шарами (PGlite, Next.js/React, Node.js core, GC, код застосунку) та топ функцій. Профіль знято під тим самим навантаженням (≈57 с, ≈50 тис. семплів) до й після оптимізації (таблиця " +
      nextTab() +
      ", рисунок " +
      nextFig() +
      ").",
  ),
  ...table("Розподіл самочасу CPU за шарами (CPU-профіль V8)", cpuRows, [0.5, 0.25, 0.25], { align: [undefined, R, R] }),
  ...figure("docs/perf/cpu-layers.png", "Самочас CPU за шарами до та після оптимізації"),
  P(
    "До оптимізації 69% часу CPU займав Postgres у WASM (перевірка прав на кожен рядок). Після – частка бази впала до 48,8%, а час рендерингу Next.js/React зріс з 3,1% до 14,1%: процес тепер обслуговує значно більше сторінок за той самий час, і вузьким місцем стає вже генерація HTML. Відповідно зросла частка GC (1,2 → 4,4%) – більше відповідей означає більше короткоживучих об’єктів.",
  ),

  H2("4.1. Профілювання clinic.js"),
  P(
    "Додатково застосовано **clinic.js** – набір профайлерів для Node.js, згаданий у методичних вказівках. `clinic doctor` автоматично діагностує тип проблеми (event loop, I/O, пам’ять) за CPU, пам’яттю, затримкою й утилізацією event loop; `clinic flame` будує flamegraph. Обидва запущено під тим самим навантаженням до й після оптимізації RLS (Node.js 22; clinic 13 не працює на Node.js 24 і на першому запуску зависає на запиті телеметрії – її вимкнено в конфігурації).",
  ),
  ...table("Навантаження під clinic doctor до та після оптимізації (15 с, 10 з’єднань)", D.clinic.table, [0.2, 0.15, 0.25, 0.15, 0.25], { align: [undefined, R, R, R, R] }),
  ...figure("docs/perf/clinic/clinic-doctor-before.png", "clinic doctor до оптимізації: затримка event loop до ≈450 мс"),
  ...figure("docs/perf/clinic/clinic-doctor-after.png", "clinic doctor після оптимізації: затримка event loop ≤ 80 мс"),
  ...figure("docs/perf/clinic/clinic-flame-after.png", "clinic flame після оптимізації: найгарячіші кадри – WASM-функції PGlite"),
  P(
    "Doctor в обох випадках позначає «Event Loop issue», але характер різний: до оптимізації затримка event loop сягала ≈450 мс (окремі запити блокували сервер), після – не більше 80 мс. Утилізація event loop лишається ≈100%, бо навантажувальний тест доводить сервер до межі, а SQL і рендеринг виконуються в одному потоці; це підтверджує рекомендацію винести базу з головного потоку. Flamegraph показує, що найгарячіші кадри – функції Postgres у WebAssembly, викликані з `execProtocolRawSync` PGlite.",
  ),

  H2("5. Аналіз коду (SonarCloud)"),
  P(
    "Інтегровано **SonarCloud**: файл `sonar-project.properties` (ключ проєкту, організація, джерела, тести, виключення згенерованих файлів, звіт покриття `coverage/lcov.info`) і крок `SonarSource/sonarqube-scan-action` у CI. Сканування запускається після тестів, тож SonarCloud отримує покриття. Крок виконується лише за наявності секрету `SONAR_TOKEN`, щоб форки й PR від Dependabot не падали без токена.",
  ),
  P(D.sonar.status.replace("{T}", String(nextTab())).replace("{F}", String(nextFig()))),
  ...table("Результати аналізу SonarCloud", D.sonar.table, [0.4, 0.3, 0.3]),
  ...figure("docs/observability/sonarcloud-summary.png", "SonarCloud: підсумок аналізу гілки main"),
  ...D.sonar.findings.map(P),
  P(
    `Додатково статичний аналіз виконують ESLint (правила TypeScript, React, Next.js, Vitest; режим \`--max-warnings 0\`) і перевірка типів \`tsc --noEmit\`. Покриття за звітом Vitest в останньому прогоні CI: рядки – ${D.coverage.lines}%, інструкції – ${D.coverage.statements}%, функції – ${D.coverage.functions}%, гілки – ${D.coverage.branches}% (${D.tests.files} файлів, ${D.tests.count} тестів, усі пройшли).`,
  ),

  H2("6. Файл .editorconfig"),
  P(
    "Створено `.editorconfig` з єдиними правилами для всіх редакторів: кодування UTF-8, кінці рядків LF, обов’язковий перенос у кінці файлу, видалення пробілів у кінці рядків, відступ – 2 пробіли, максимальна довжина рядка – 160 символів. Для Markdown пробіли в кінці рядка зберігаються (примусовий перенос), для Makefile – табуляція, для бінарних файлів (PNG, PDF, DOCX) правила вимкнено.",
  ),

  H2("7. Сканування вразливостей (Trivy)"),
  P(
    "Налаштування Trivy – у `trivy.yaml` (рівні CRITICAL/HIGH/MEDIUM, сканери vuln, secret, misconfig, виключені каталоги збірки) і `.trivyignore` (свідомо прийняті знахідки з причиною; наразі порожній). У CI виконуються: сканування файлової системи (залежності npm з `package-lock.json`, секрети, помилки конфігурації Dockerfile), те саме у форматі SARIF для вкладки Security → Code scanning, збірка й сканування Docker-образу та «ворота» – збірка падає, якщо є CRITICAL-вразливість із доступним виправленням.",
  ),
  ...table(
    "Результати сканування Trivy",
    [
      ["Ціль", "Перший прогін", "Після виправлень"],
      ["Залежності npm (`package-lock.json`)", T.fsDeps, T.fsDeps],
      ["Секрети в репозиторії", T.secrets, T.secrets],
      ["Конфігурація Dockerfile", T.misconfig, T.misconfig],
      ["Образ: пакети Alpine", T.imageOsBefore, T.imageOsAfter],
      ["Образ: пакети Node.js", T.imageNodeBefore, T.imageNodeAfter],
    ],
    [0.4, 0.3, 0.3],
  ),
  P(
    "Усі 10 HIGH-вразливостей образу першого прогону (`brace-expansion`, `ip-address`, `pacote`, `sigstore`) знаходилися не в залежностях застосунку, а в **npm, вбудованому в базовий образ** `node:22-alpine`. У рантаймі npm не потрібен (запуск – `node server.mjs`), тому у фінальній стадії Dockerfile npm, npx і corepack видалено, а пакети Alpine оновлюються (`apk upgrade`). Окремо `npm audit` до оновлення залежностей показував 7 вразливостей середнього рівня (ланцюжок `typescript-eslint` → `minimatch`), після оновлення – 0 (звіти в `docs/security`).",
  ),

  H2("8. Метрики (Prometheus, Grafana)"),
  P(
    "Метрики експортуються бібліотекою `@prometheus-io/client` на ендпоінт `/metrics`. Зібрано такі групи: HTTP (`http_requests_total`, `http_request_duration_seconds` з мітками method, route, status; ідентифікатори в шляхах нормалізуються до `[id]`, щоб не роздувати кардинальність), база даних (`db_query_duration_seconds` за операцією й таблицею/функцією, `db_lock_wait_seconds` – час у черзі до PGlite), бізнес-події (`app_business_events_total`: запуск процесу, завершення задачі, збереження версії шаблону, розбір документа, вхід, помилка сервера), заглушка AI (`ai_stub_duration_seconds`) і стандартні метрики процесу (CPU, RSS, heap, external, затримка event loop, GC).",
  ),
  P(
    "У `docker-compose.yml` піднімається стек: застосунок, **Prometheus** (збір кожні 5 с, правила алертів `HighErrorRate`, `SlowRequestsP95`, `EventLoopLag`, `HighMemory`), **Grafana** з автоматично підключеним дашбордом із 15 панелей (RPS, затримки p50/p95/p99 за маршрутами, частка помилок, CPU, пам’ять, event loop, запити до БД, GC, бізнес-події, очікування в черзі PGlite) і **Jaeger**. Workflow `observability.yml` у GitHub Actions піднімає цей стек, дає навантаження й зберігає знімки дашбордів як артефакт.",
  ),
  ...figure("docs/observability/grafana-dashboard.png", "Дашборд Grafana «Property Workflows» під навантаженням"),
  ...figure("docs/observability/prometheus-p95.png", "Prometheus: p95-затримка за маршрутами"),
  P(D.promSummaryText),

  H2("9. CI у GitHub Actions"),
  P(
    "Workflow `.github/workflows/ci.yml` запускається на кожен push у main, на кожен pull request і вручну. Задача **Build, lint, test**: встановлення залежностей (`npm ci`), ESLint, перевірка типів, тести Vitest з покриттям, збірка Next.js, smoke-тест (сервер, `/api/health`, `/metrics`) і коротке навантаження, збереження покриття й результатів навантаження як артефакту, сканування SonarCloud. Задача **Trivy** (паралельно): сканування файлової системи й образу, SARIF у Code scanning, «ворота» на CRITICAL і підсумок у Job Summary. Додатково `observability.yml` перевіряє стек спостереження під навантаженням, а Dependabot щотижня пропонує оновлення npm, Docker і GitHub Actions (мажорні версії – вручну).",
  ),
  ...figure("docs/architecture/ci-pipeline.png", "Схема CI-процесу"),
  P(`Стан CI на момент здачі: ${D.ciStatus}`),

  H2("10. Архітектурні діаграми (C4 Model)"),
  P(
    "Діаграми побудовано в draw.io за шаблоном C4 (файл `docs/architecture/property-workflows-c4.drawio`, PNG-експорт там само). Рівень 1 (Context) показує користувачів системи (менеджер, адміністратор, підрядник) і зовнішні системи спостереження. Рівень 2 (Containers) показує контейнери в межах процесу Node.js – HTTP-сервер, Next.js App Router, DB-клієнт, сесію і вхід, заглушку AI, PGlite – та позначками M / T / L місця збору метрик, трейсів і журналів, а також потоки даних до Prometheus, Grafana, Jaeger і журналів.",
  ),
  ...figure("docs/architecture/c4-context.png", "C4, рівень 1 – контекст системи Property Workflows"),
  ...figure("docs/architecture/c4-container.png", "C4, рівень 2 – контейнери й точки збору метрик (M), трейсів (T) і журналів (L)"),

  H2("11. Застосовані інструменти"),
  ...table(
    "Інструменти, використані в роботі",
    [
      ["Призначення", "Інструмент", "Де в проєкті"],
      ["Навантаження", "autocannon", "`scripts/load-test.mjs`, `scripts/perf-run.sh`"],
      ["Ресурси процесу", "`/metrics` + `/proc/<pid>`", "`scripts/sample-metrics.mjs`"],
      ["Профілювання", "V8 `--cpu-prof`, `--heap-prof`, Chrome DevTools", "`npm run profile:*`, `scripts/cpuprofile-summary.mjs`"],
      ["Діагностика Node.js", "clinic.js (Doctor, Flame)", "`reports/clinic`, `docs/perf/clinic`"],
      ["Витоки пам’яті", "soak-тест, heap snapshot V8", "`scripts/soak-test.sh`, `scripts/heap-diff.mjs`"],
      ["Клієнтська частина", "Lighthouse, аналіз чанків", "`scripts/lighthouse.sh`, `scripts/bundle-report.mjs`"],
      ["Трейсинг", "OpenTelemetry SDK, Jaeger", "`src/instrumentation*.ts`, `src/lib/observability/tracing.ts`"],
      ["Журнали", "JSON-логер з traceId", "`src/lib/log.ts`"],
      ["Метрики", "Prometheus client, Prometheus, Grafana", "`src/lib/observability/metrics.ts`, `observability/`"],
      ["Якість коду", "SonarCloud, ESLint, TypeScript", "`sonar-project.properties`, `eslint.config.mjs`"],
      ["Стиль коду", "EditorConfig", "`.editorconfig`"],
      ["Безпека", "Trivy, npm audit, Dependabot", "`trivy.yaml`, `.github/dependabot.yml`"],
      ["CI", "GitHub Actions", "`.github/workflows/ci.yml`, `observability.yml`"],
      ["Контейнеризація", "Docker, Docker Compose", "`Dockerfile`, `docker-compose.yml`"],
      ["Діаграми", "draw.io (C4 Model)", "`docs/architecture/`"],
    ],
    [0.2, 0.36, 0.44],
  ),

  H1("Виявлені проблеми"),
  ...numbered(D.problems),
  H1("Рекомендації щодо покращення"),
  ...numbered(D.recommendations),

  H1("Висновки"),
  ...D.conclusions.map(P),

  H1("Список використаних джерел"),
  ...numbered([
    "CI/CD explained. GitHub Resources. URL: https://github.com/resources/articles/devops/ci-cd",
    "SonarQube Cloud documentation. URL: https://docs.sonarsource.com/sonarqube-cloud/",
    "The C4 model for visualising software architecture. URL: https://c4model.com/",
    "OpenTelemetry JavaScript documentation. URL: https://opentelemetry.io/docs/languages/js/",
    "Prometheus documentation. URL: https://prometheus.io/docs/",
    "Trivy documentation. URL: https://trivy.dev/",
    "Яковина В. С. Операційні системи. Конспект лекцій. – Львів: НУ «Львівська політехніка», 2016. – 128 с.",
    "Мельник Р. А. Програмування веб-застосувань (фронт-енд та бек-енд): навч. посіб. – Львів: Вид-во Львів. політехніки, 2018. – 248 с.",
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

Packer.toBuffer(doc).then((buf) => {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  console.log(`written ${outPath} (${(buf.length / 1024).toFixed(0)} KB), figures: ${fig}, tables: ${tab}`);
});
