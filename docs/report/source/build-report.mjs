// Генератор звіту до Лаб. 1: опис ходу роботи від першої особи за пунктами завдання.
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

  H1("Хід роботи", true),

  H2("1. Вибір проєкту"),
  P(
    "Для лабораторної роботи я взяв свій проєкт Property Workflows — вебзастосунок для агенції з управління нерухомістю. У ньому менеджер створює шаблони процесів із задачами, запускає процес для конкретної квартири чи випадку, призначає виконавців і відмічає виконання задач; є ролі адміністратора, менеджера та підрядника. Ще одна функція — розбір документа (листа мешканця чи кошторису) на поля форми. Застосунок написаний на Next.js 16 і React 19 з TypeScript, дані зберігаються в PostgreSQL з політиками безпеки на рівні рядків (RLS).",
  ),
  P(
    "Спочатку проєкт працював на хмарному Supabase, тому для зручної роботи на своєму комп'ютері я замінив його на PGlite — це PostgreSQL, скомпільований у WebAssembly, який працює прямо всередині процесу Node.js. Усі SQL-міграції з RLS при цьому лишилися без змін. Вхід через Supabase Auth я замінив на простий локальний (паролі з хешуванням scrypt і підписаний cookie сесії), а виклик мовної моделі — на заглушку, яка повертає відповідь у тому самому форматі. Також я додав власний сервер `server.mjs`, через який проходить кожен HTTP-запит: він знадобився для метрик і профілювання. Код проєкту я виклав у публічний репозиторій на GitHub: " +
      D.repoUrl +
      ".",
  ),

  H2("2. Аналіз продуктивності (CPU, I/O, memory)"),
  P(
    "Для аналізу продуктивності я написав навантажувальний тест на бібліотеці autocannon (`scripts/load-test.mjs`). Він по черзі навантажує шість сторінок — головну, список запусків, сторінку запуску, шаблони, перевірку стану й метрики — протягом 15 секунд у 10 паралельних з'єднань. Паралельно працює мій семплер (`scripts/sample-metrics.mjs`), який раз на секунду записує завантаження процесора, використання пам'яті, затримку event loop, роботу збирача сміття, час запитів до бази та обсяг читання й запису. Усе це разом запускає скрипт `scripts/perf-run.sh`, а за результатами я будував графіки.",
  ),
  P(
    "Уже перший прогін на базі з тисячею запусків показав проблему: сторінки `/` і `/runs` обробляли лише 1,9 запиту за секунду, медіанний час відповіді був близько 4 секунд, а event loop блокувався до 1,1 секунди. Я переглянув план виконання запиту через `EXPLAIN` і побачив, що політика RLS для таблиці запусків викликає функцію перевірки прав `can_see_run(id)` окремо для кожного рядка. Я переписав цю політику новою міграцією так, щоб список доступних запусків обчислювався один раз на запит, і додав індекс. Права доступу при цьому не змінилися — це підтвердили всі тести бази даних. Після цього я повторив вимірювання (таблиця 1, рисунок 1).",
  ),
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
    "Щодо ресурсів, процес під навантаженням повністю завантажує одне ядро процесора (близько 105%), бо і застосунок, і вбудована база працюють в одному потоці. Після оптимізації завантаження лишилося тим самим, але за той самий час сервер обробляє в 5–19 разів більше запитів. Пам'ять процесу (RSS) тримається на рівні 0,9–1,0 ГБ, з яких приблизно 210 МБ займає база у WebAssembly, а сама купа JavaScript — 120–130 МБ. Запис на диск виявився мізерним (близько 0,5 КБ/с), тож головним вузьким місцем було не введення-виведення, а виконання SQL у головному потоці.",
  ),
  P(
    "Щоб перевірити, чи немає витоків пам'яті, я провів окремий тривалий тест на 13 хвилин (`scripts/soak-test.sh`) і зробив знімки купи V8 після першого та останнього циклу навантаження. Купа за цей час зросла лише на 0,74 МБ, і це був скомпільований код, а не дані, тобто витоку пам'яті немає.",
  ),
  P(
    "Крім серверної частини, я перевірив сторінки в браузері інструментом Lighthouse. Майже всі сторінки отримали 95–100 балів, але сторінка входу мала лише 62 бали і блокувала браузер на 1,8 секунди. З'ясувалося, що перевірка підтримки WebGL для 3D-анімації створювала зайвий графічний контекст саме тоді, коли поруч компілювався шейдер фону. Я замінив цю перевірку на легшу, після чого сторінка входу отримала 99 балів (рисунок 2).",
  ),
  ...figure("docs/perf/lighthouse-login.png", "Lighthouse для сторінки входу до та після виправлення"),

  H2("3. Логування та трейсинг"),
  P(
    "Для журналів я зробив модуль `src/lib/log.ts`, який записує кожну подію одним рядком JSON. До журналу потрапляють лише заздалегідь дозволені поля, тому туди не може випадково потрапити текст користувача чи персональні дані, а до кожного рядка автоматично додається ідентифікатор трейсу.",
  ),
  P(
    "Для трейсингу я підключив OpenTelemetry з експортом у Jaeger, якого підняв через `docker-compose.yml`. Next.js сам створює span-и для обробки запиту й рендерингу сторінки, а я додав власні — для запитів до бази, входу та розбору документа. Тепер у Jaeger можна відкрити будь-який запит і побачити, скільки часу зайняв кожен його етап (рисунок 3).",
  ),
  ...figure("docs/observability/jaeger-trace-runs.png", "Jaeger: дерево span-ів одного запиту GET /runs"),

  H2("4. Профілювання"),
  P(
    "Для профілювання я використав вбудований профайлер V8 і додав у проєкт команди `npm run profile:cpu` та `npm run profile:heap`. Щоб не розбиратися в сирому профілі вручну, я написав скрипт `scripts/cpuprofile-summary.mjs`, який рахує, скільки часу процесора припадає на базу даних, Next.js і React, збирач сміття та власний код. За цими профілями до оптимізації база займала 69% часу процесора, а після — 49%.",
  ),
  P(
    "Додатково я спробував clinic.js, який згадано в методичних вказівках. Його модуль Doctor підтвердив проблему з event loop: до оптимізації затримка доходила приблизно до 450 мс, а після не перевищувала 80 мс (рисунок 4).",
  ),
  ...figure("docs/perf/clinic/clinic-doctor-before.png", "clinic.js Doctor до оптимізації: затримка event loop до ≈450 мс"),

  H2("5. Аналіз коду (SonarCloud)"),
  P(
    "Для аналізу коду я обрав SonarCloud. Я створив у ньому проєкт, підключив свій репозиторій з GitHub і вимкнув автоматичний аналіз, щоб аналіз запускався з CI. Потім створив токен доступу й додав його в налаштування репозиторію як секрет `SONAR_TOKEN`, а в проєкт — файл `sonar-project.properties` з описом джерел, тестів і звіту покриття.",
  ),
  P(
    "Перший аналіз знайшов 3 помилки (сортування без функції порівняння, необроблений проміс і точне порівняння дробових чисел) і 14 зауважень безпеки в допоміжних скриптах, які брали шлях до файлу чи адресу з аргументів командного рядка без перевірки. Я виправив усі знайдені проблеми, і тепер проєкт має 0 помилок і 0 вразливостей, усі рейтинги якості A, дублювання коду 0,2% і покриття тестами 67%, а Quality Gate пройдено (рисунок 5).",
  ),
  ...figure("docs/observability/sonarcloud-summary.png", "SonarCloud: підсумок аналізу гілки main"),

  H2("6. Файл .editorconfig"),
  P(
    "Щоб код у всіх редакторах оформлювався однаково, я створив файл `.editorconfig`. У ньому задано кодування UTF-8, кінці рядків LF, відступ у 2 пробіли, обов'язковий перенос рядка в кінці файлу, видалення пробілів у кінці рядків і максимальну довжину рядка 160 символів. Для Markdown і бінарних файлів я додав окремі правила.",
  ),

  H2("7. Сканування вразливостей (Trivy)"),
  P(
    "Для перевірки безпеки я підключив Trivy. У файлі `trivy.yaml` я налаштував пошук вразливостей, секретів і помилок конфігурації рівнів CRITICAL, HIGH і MEDIUM, а в CI додав сканування файлів проєкту і зібраного Docker-образу. Також я додав перевірку, яка зупиняє збірку, якщо знайдено критичну вразливість, для якої вже є виправлення.",
  ),
  P(
    "Залежності проєкту, секрети й Dockerfile пройшли перевірку без зауважень, а от у Docker-образі Trivy знайшов 29 вразливостей, з них 10 високого рівня. Усі вони були в менеджері пакетів npm, який входить до базового образу Node.js, хоча для роботи застосунку він не потрібен. Я прибрав npm з фінального образу, і повторне сканування показало 0 вразливостей. Окремо `npm audit` знаходив 7 вразливостей середнього рівня, які зникли після оновлення залежностей.",
  ),

  H2("8. Метрики (Prometheus, Grafana)"),
  P(
    "Для метрик я додав ендпоінт `/metrics` у форматі Prometheus. Він показує кількість і тривалість HTTP-запитів за маршрутами, час запитів до бази, бізнес-події (запуск процесу, завершення задачі, вхід користувача), а також стандартні метрики процесу: процесор, пам'ять, затримку event loop і роботу збирача сміття. У `docker-compose.yml` я підняв Prometheus, який збирає метрики кожні 5 секунд і має правила алертів, та Grafana з дашбордом на 15 панелей. На рисунку 6 показано цей дашборд під навантаженням.",
  ),
  ...figure("docs/observability/grafana-dashboard.png", "Дашборд Grafana під навантаженням"),

  H2("9. CI у GitHub Actions"),
  P(
    "Для автоматизації я налаштував workflow `.github/workflows/ci.yml`, який запускається на кожен коміт і pull request. Він встановлює залежності, перевіряє стиль коду ESLint і типи TypeScript, запускає 519 тестів із підрахунком покриття, збирає проєкт, запускає сервер для швидкої перевірки й короткого навантаження, а також виконує аналіз SonarCloud і сканування Trivy. Окремий workflow `observability.yml` піднімає Prometheus, Grafana і Jaeger, дає навантаження і зберігає знімки дашбордів.",
  ),
  P(
    "Наприкінці я увімкнув захист гілки main: тепер зміни потрапляють у неї тільки через pull request і лише тоді, коли пройшли збірка, Trivy і перевірка якості SonarCloud. Схему CI показано на рисунку 7.",
  ),
  ...figure("docs/architecture/ci-pipeline.png", "Схема CI-процесу"),

  H2("10. Архітектурна діаграма (C4 Model)"),
  P(
    "Архітектуру застосунку я описав двома діаграмами C4 у draw.io. Діаграма першого рівня показує систему в контексті — користувачів і зовнішні сервіси, з якими вона взаємодіє (рисунок 8). Діаграма другого рівня показує контейнери всередині застосунку: HTTP-сервер, Next.js, клієнт бази, вхід і сесію, заглушку AI та саму базу. Позначками M, T і L я відмітив, де збираються метрики, трейси й журнали і куди вони передаються (рисунок 9).",
  ),
  ...figure("docs/architecture/c4-context.png", "C4, рівень 1 — контекст системи"),
  ...figure("docs/architecture/c4-container.png", "C4, рівень 2 — контейнери й точки збору метрик (M), трейсів (T) і журналів (L)"),

  H1("Виявлені проблеми"),
  P(
    "Найсерйознішою проблемою виявилася перевірка прав доступу для кожного рядка в базі: вона блокувала сервер і робила головні сторінки дуже повільними. Після виправлення пропускна здатність зросла в 5–19 разів. Друга проблема архітектурна — застосунок і вбудована база працюють в одному потоці, тож під великим навантаженням це стає стелею продуктивності. Також я знайшов і виправив зайву перевірку WebGL, яка блокувала браузер на сторінці входу, 29 вразливостей у Docker-образі через npm у базовому образі, а також 3 помилки й 14 зауважень безпеки, які показав SonarCloud.",
  ),

  H1("Рекомендації щодо покращення"),
  P(
    "Насамперед варто винести базу даних в окремий сервер PostgreSQL, щоб запити до неї не виконувалися в головному потоці застосунку. У навантажувальний тест корисно додати сценарії запису і поріг затримки, при перевищенні якого CI не проходить, а Lighthouse — запускати в CI з бюджетом продуктивності. Також варто підняти покриття тестами до 80%, розібрати 31 зауваження SonarCloud щодо доступності інтерфейсу і налаштувати надсилання алертів на пошту чи в месенджер.",
  ),

  H1("Висновки"),
  P(
    "У ході лабораторної роботи я інтегрував у власний проєкт інструменти аналізу продуктивності, логування, трейсингу, профілювання, метрик, аналізу коду й безпеки та автоматизував їх у GitHub Actions. Аналіз продуктивності дав практичний результат: я знайшов і виправив перевірку прав для кожного рядка, завдяки чому головні сторінки стали швидшими в 5–19 разів (час відповіді зменшився приблизно з 4 с до 0,27 с). Lighthouse допоміг знайти й виправити блокування браузера на сторінці входу (з 62 до 99 балів), а тривалий тест підтвердив, що витоків пам'яті немає.",
  ),
  P(
    "SonarCloud і Trivy знайшли помилки й вразливості, які я виправив, тож зараз проєкт має 0 помилок і 0 вразливостей, усі рейтинги якості A, а Docker-образ не містить відомих вразливостей. CI перевіряє кожну зміну автоматично, а захист гілки main не дає злити код, який не пройшов перевірки.",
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
