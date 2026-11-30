// Генератор звіту до Лаб. 2 (Azure): опис ходу роботи від першої особи.
//   npm i --no-save docx@9.5.1 && node docs/report/source/build-report-lab2.mjs . docs/report/source/report-data.json docs/report/lab2-report.docx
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
const H1 = (text, pageBreakBefore = false, alignment = AlignmentType.CENTER) =>
  new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore, alignment, children: [run(text.toUpperCase(), { bold: true })] });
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
  center("до лабораторної роботи №2"),
  center("з дисципліни «Аналіз продуктивності та оптимізація програмного забезпечення»"),
  center("на тему: «Оптимізація програмного забезпечення через інтеграцію cloud сервісів»", { before: 240 }),
  right("Виконав:", { bold: true, before: 2400 }),
  right(`студент групи ${D.student.group}`),
  right(D.student.name),
  right("Прийняв:", { bold: true, before: 360 }),
  right(D.teacher),
  center(`Львів – ${D.year}`, { before: 2200 }),
];

// ── Зміст роботи ────────────────────────────────────────────────────────────────────────────────────────────────
const body = [
  H1("Тема", true, AlignmentType.LEFT),
  P("Оптимізація програмного забезпечення через інтеграцію cloud сервісів різних провайдерів (AWS, Google Cloud, Azure)."),
  H1("Мета роботи", false, AlignmentType.LEFT),
  P(
    "Ознайомитися з інтеграцією та конфігурацією кількох cloud-сервісів, навчитися приймати архітектурні рішення, що покращують продуктивність програмного забезпечення, забезпечуючи масштабованість, відмовостійкість і автоматизацію процесів.",
  ),
  H1("Постановка завдання"),
  ...steps([
    "Створити архітектурну діаграму рішення в draw.io з інтеграцією кількох cloud-сервісів.",
    "Реалізувати рішення в одного з провайдерів (AWS, GCP, Azure) з обов'язковими сервісами: віртуальні машини, об'єктне сховище, Pub/Sub, моніторинг і логування, serverless-функції.",
    "Опціонально описати інфраструктуру як код (Terraform) і використати Docker.",
    "Розгорнути на віртуальній машині власний серверний вебзастосунок.",
    "Підготувати звіт: які сервіси використано і чому, майбутні оптимізації, поведінка рішення під високим навантаженням.",
  ]),

  H1("Хід роботи", true),

  H2("1. Вимоги до рішення"),
  P(
    "За основу я взяв той самий проєкт, що й у першій лабораторній, — вебзастосунок Property Workflows для агенції з управління нерухомістю. Функціональні вимоги до нього такі: менеджер запускає процес за шаблоном і веде задачі, підрядник бачить і виконує лише свої задачі, адміністратор редагує шаблони й зберігає їхні версії. Окрема функція — розбір документа (листа мешканця чи кошторису): система пропонує значення, а людина перевіряє їх і зберігає. Також система має повідомляти про важливі події (запуск процесу, завершення, застряглі запуски) і вести їх аудит.",
  ),
  P(
    "Нефункціональні вимоги я сформулював так: доступ лише через HTTPS; жодних паролів і ключів доступу в коді та конфігурації; кожен компонент має лише ті права, які йому потрібні; повільна операція (розбір документа) не повинна гальмувати вебсервер навіть під час сплеску; усі частини системи мають надсилати журнали й трейси в одне місце; інфраструктура має створюватися автоматично; вартість має вкладатися в пробний кредит.",
  ),

  H2("2. Вибір провайдера і шаблонів проєктування"),
  P(
    "Я обрав Microsoft Azure: у нього є всі обов'язкові категорії сервісів, а дані проєкту — реляційні з політиками RLS, тож їх можна перенести в керований PostgreSQL без переписування. Під час проєктування я спирався на шаблони з Azure Architecture Center. Головний з них — Queue-Based Load Leveling: розбір документа я виніс у чергу, щоб сплеск запитів накопичувався в черзі, а не навантажував вебсервер. Для подій домену використав Publisher/Subscriber: вебзастосунок публікує подію в topic і не знає, хто її обробляє. Для виклику зовнішньої мовної моделі застосував Retry і Circuit Breaker, для статики — Static Content Hosting, для секретів — External Configuration Store (Key Vault), а для доступу між сервісами — Managed Identity замість ключів.",
  ),

  H2("3. Архітектура рішення"),
  P(
    "Архітектуру рішення я намалював у draw.io (рисунок 1), а в таблиці 1 зібрав, які сервіси Azure використав і навіщо. Користувач заходить на вебзастосунок через HTTPS; статика сайту завантажується напряму з Blob Storage. Вебзастосунок працює на віртуальній машині в Docker, дані зберігає в PostgreSQL, а документи на розбір передає через Blob Storage і чергу Service Bus у Azure Functions. Події домену йдуть у topic Service Bus, на який підписані ще дві функції. Секрети лежать у Key Vault, а журнали й трейси всіх компонентів збираються в Azure Monitor.",
  ),
  ...figure("docs/architecture/lab2/azure-architecture.png", "Архітектура рішення в Azure"),
  ...table(
    "Використані сервіси Azure",
    [
      ["Категорія", "Сервіс Azure", "Для чого в проєкті"],
      ["Virtual Machines", "Azure VM (B2ts_v2, Ubuntu 24.04)", "вебзастосунок у Docker за Caddy (HTTPS)"],
      ["Object Storage", "Blob Storage", "статика сайту, тексти документів на розбір, архів подій"],
      ["Pub/Sub", "Service Bus (Standard)", "черга розбору документів і topic подій домену"],
      ["Serverless Functions", "Azure Functions (Flex Consumption)", "розбір документа, сповіщення, аудит, щогодинне обслуговування"],
      ["Monitoring & Logging", "Application Insights, Log Analytics", "запити, залежності, трейси й журнали всіх компонентів"],
      ["База даних", "PostgreSQL Flexible Server", "дані застосунку з RLS і SQL-функціями"],
      ["Безпека", "Key Vault, Managed Identity, RBAC", "секрети й доступ між сервісами без ключів"],
      ["Інфраструктура як код", "Terraform", "створення всіх ресурсів однією командою"],
    ],
    [0.22, 0.32, 0.46],
  ),
  P(
    "CDN (Azure Front Door) я теж описав у Terraform, але залишив вимкненим: на пробній і студентській підписках Azure забороняє створювати Front Door. Статика й без нього віддається з Blob Storage з кешуванням на рік.",
  ),

  H2("4. Варіанти використання"),
  P(
    "Діаграму варіантів використання я побудував у нотації UML (рисунок 2). Менеджер запускає процеси за шаблоном, переглядає запуски, зберігає документи запуску й позначає задачі виконаними. Адміністратор пов'язаний з менеджером узагальненням: він може все те саме, що й менеджер, і додатково редагує шаблони процесів. Підрядник бачить лише свої задачі, позначає їх виконаними й додає до них документи. Окремий актор — таймер Azure Functions: щогодини він нагадує про запуски, у яких давно немає руху, і прибирає тимчасові чернетки.",
  ),
  P(
    "Зв'язки «extend» показують необов'язкову поведінку. Під час редагування шаблону адміністратор може зберегти його версію. Перед збереженням документа менеджер може запустити фоновий розбір, щоб система сама заповнила поля, а цей розбір, якщо налаштовано ключ, виконується мовною моделлю через OpenRouter.",
  ),
  ...figure("docs/architecture/lab2/use-cases.png", "UML-діаграма варіантів використання"),

  H2("5. Зміни в застосунку"),
  P(
    "Найбільша зміна — база даних. У першій лабораторній застосунок використовував вбудований PGlite, і саме він був вузьким місцем, бо виконував SQL у головному потоці. Тепер застосунок підключається до PostgreSQL Flexible Server через пул з'єднань. Я написав драйвер з тим самим інтерфейсом, тож решта коду не змінилася, а міграції зробив ідемпотентними: окрема команда застосовує лише нові міграції. Застосунок підключається до бази роллю `pw_app`, а функції — роллю `pw_worker`. Обидві ролі мають тільки ті права, які їм потрібні, і лише після явного перемикання ролі.",
  ),
  P(
    "Розбір документа став асинхронним. Раніше сторінка чекала відповідь моделі прямо в запиті користувача, а тепер серверна дія створює чернетку, кладе текст у Blob Storage, а повідомлення — у чергу і одразу відповідає. Сторінка поки показує «Reading the document…» і раз на секунду перевіряє, чи готовий результат. Також після запуску процесу, завершення задачі чи збереження документа застосунок публікує подію в topic Service Bus. Робить він це вже після відповіді користувачу, тож черга не додає затримки. Телеметрію я переключив з Jaeger на Azure Monitor (Application Insights), а статику сайту — на Blob Storage.",
  ),

  H2("6. Azure Functions"),
  P(
    "Я створив чотири функції на Node.js 22. `parseDocument` спрацьовує на повідомлення в черзі: читає текст із Blob Storage, розбирає його, записує пропозицію в базу, видаляє текст і публікує подію `document.parsed`. Для розбору вона може викликати модель через OpenRouter з повторними спробами й автоматичним вимкненням, якщо сервіс недоступний; якщо ключа немає або модель не відповідає, використовується локальний розбір за правилами. `notifyOnDomainEvent` і `archiveDomainEvent` підписані на topic подій: перша формує сповіщення, друга дописує подію в щоденний файл аудиту в Blob Storage. `maintenance` запускається щогодини за таймером. Логіку функцій я написав окремо від рантайму Azure, тому вона покрита звичайними тестами.",
  ),

  H2("7. Інфраструктура як код і розгортання"),
  P(
    "Усю інфраструктуру я описав у Terraform (каталог `infra/`): мережу, віртуальну машину, PostgreSQL, Blob Storage, Service Bus, Function App, Key Vault, моніторинг і всі призначення ролей. Віртуальна машина під час першого запуску сама встановлює Docker і Azure CLI. Образ застосунку збирає GitHub Actions і публікує в GitHub Container Registry, а скрипт `infra/deploy.sh` розгортає нову версію: віртуальна машина бере секрети з Key Vault своєю ідентичністю, застосовує міграції, вивантажує статику в Blob Storage і перезапускає контейнери.",
  ),
  P(
    "Під час розгортання я зіткнувся з кількома проблемами. У регіоні Sweden Central не вистачило потужностей для обраних розмірів VM і бази, тому я взяв сусідні розміри, які запропонував Azure. На пробній підписці заборонена збірка образів у Azure Container Registry, тож я переніс збірку в GitHub Actions і відмовився від ACR. Наскрізна перевірка в хмарі знайшла помилку в правах бази: роль користувача не мала права викликати функцію створення чернетки. Я виправив її новою міграцією і додав тест, який перевіряє це на справжніх ролях. Також виявилося, що вхідні HTTP-запити не потрапляють в Application Insights, бо телеметрія вмикалася запізно; я перемістив її запуск на самий початок процесу.",
  ),

  H2("8. Перевірка роботи"),
  P(
    "Після розгортання застосунок відповідає за адресою https://pwlab29fcpz.swedencentral.cloudapp.azure.com, перевірка стану повертає `ok` для бази, HTTP перенаправляється на HTTPS, а метрики Prometheus закриті від інтернету. Щоб перевірити весь ланцюжок, я написав скрипт, який від імені демо-менеджера створює чернетку, кладе текст у Blob Storage і повідомлення в чергу, а потім чекає результат. Перший документ було розібрано за 11,4 с — більшу частину часу забрав холодний старт функції після простою. Наступний документ було розібрано за 1,2 с, і система правильно визначила категорію «plumbing» і телефон з тексту.",
  ),

  H2("9. Поведінка під навантаженням"),
  P(
    "Спочатку я навантажив вебзастосунок тим самим тестом, що й у першій лабораторній: 20 секунд на сторінку, 10 паралельних з'єднань (таблиця 2). Тест запускався на тій самій віртуальній машині, тому частина процесора йшла на генерацію навантаження. З мого комп'ютера через інтернет і HTTPS перевірка стану витримала 236 запитів за секунду з медіаною 38 мс, а сторінка входу — 76 запитів за секунду з медіаною 124 мс; помилок не було.",
  ),
  ...table(
    "Навантаження на вебзастосунок у Azure (20 с, 10 з'єднань)",
    [
      ["Сторінка", "Запитів/с", "Медіана, мс", "p99, мс", "Помилки"],
      ["`/api/health`", "302", "28", "90", "0"],
      ["`/`", "40", "234", "361", "0"],
      ["`/runs`", "26", "363", "713", "0"],
      ["`/runs/[id]`", "41", "205", "1009", "0"],
      ["`/templates`", "60", "145", "350", "0"],
    ],
    [0.28, 0.18, 0.18, 0.18, 0.18],
  ),
  P(
    "Ті самі запити видно в Application Insights (таблиця 3). Кожна сторінка робить кілька запитів до бази; середній запит до PostgreSQL триває близько 11 мс, тому база на окремому сервері додає затримку, але більше не блокує вебсервер, як це було з PGlite.",
  ),
  ...table(
    "Час обробки запитів за даними Application Insights",
    [
      ["Маршрут", "Запитів", "p50, мс", "p95, мс", "Помилки"],
      ["`/api/health`", "5526", "11", "27", "0"],
      ["`/templates`", "990", "143", "308", "0"],
      ["`/runs/[id]`", "873", "200", "334", "0"],
      ["`/`", "807", "231", "318", "0"],
      ["`/runs`", "538", "356", "445", "0"],
    ],
    [0.28, 0.18, 0.18, 0.18, 0.18],
  ),
  P(
    "Найцікавіше — поведінка черги під сплеском. Я одночасно поставив у чергу 200 документів: функції розібрали їх за 4 секунди, тобто близько 50 документів за секунду. Потім я поставив 1000 документів: перші 10 секунд функції масштабувалися після простою, а далі розбирали до 300 документів за секунду, і вся тисяча була готова за 15 секунд. Application Insights показав до 15 екземплярів функцій одночасно; середній час розбору одного документа — 196 мс, p95 — 305 мс, помилок не було. Вебсервер при цьому навантаження не відчував, бо лише ставив повідомлення в чергу.",
  ),
  P(
    "Отже, під великим навантаженням рішення поводиться так. Обробка документів масштабується автоматично: черга приймає будь-який сплеск, а кількість функцій росте разом із довжиною черги. Вузьким місцем лишається один вебсервер на віртуальній машині з двома ядрами — при великій кількості користувачів зростатиме час відповіді сторінок. Друге обмеження — кількість з'єднань до бази, тому розмір пулу з'єднань і максимальну кількість екземплярів функцій я обмежив.",
  ),

  H2("10. Безпека і вартість"),
  P(
    "У рішенні немає жодного ключа доступу: віртуальна машина й функції звертаються до Blob Storage, Service Bus і Key Vault через свої Managed Identity, а права видані через RBAC окремо на кожен ресурс. У Service Bus ключі доступу (SAS) вимкнені взагалі. Паролі до бази згенеровані Terraform і зберігаються лише в Key Vault. Сайт працює тільки через HTTPS з сертифікатом Let's Encrypt.",
  ),
  P(
    "За цінами Azure для Sweden Central рішення коштує приблизно 1,85 долара на добу: найбільше — PostgreSQL (близько 1,1 долара), Service Bus Standard (0,32), віртуальна машина (0,26), публічна IP-адреса й диск (0,17). Функції, Blob Storage, Key Vault і моніторинг вкладаються в безкоштовні ліміти. Після захисту всі ресурси видаляються однією командою `terraform destroy`.",
  ),

  H1("Майбутні оптимізації"),
  P(
    "Щоб вебсервер не був єдиною точкою відмови, його варто перенести в групу віртуальних машин (Virtual Machine Scale Set) за балансувальником навантаження або в Azure Container Apps з автоматичним масштабуванням. Для статики й кешування сторінок на краю мережі варто ввімкнути Azure Front Door, який уже описаний у Terraform, — на платній підписці. Базу й функції краще перевести в приватну мережу через Private Endpoint, а вхід у базу — на Microsoft Entra ID без паролів. Для гарантованої доставки подій варто застосувати шаблон Transactional Outbox, а для частих однакових запитів — кеш Azure Cache for Redis за шаблоном Cache-Aside. Для справжнього розбору документів моделлю можна підключити ключ OpenRouter або Azure OpenAI.",
  ),

  H1("Висновки"),
  P(
    "У ході лабораторної роботи я переніс власний вебзастосунок у Microsoft Azure й інтегрував кілька хмарних сервісів: віртуальну машину, PostgreSQL, Blob Storage, Service Bus, Azure Functions, Key Vault і Azure Monitor. Уся інфраструктура описана в Terraform, образ збирається в GitHub Actions, а розгортання виконується одним скриптом. Доступ між сервісами працює без ключів через Managed Identity.",
  ),
  P(
    "Головна архітектурна зміна — асинхронний розбір документів через чергу і функції. Вона показала себе під навантаженням: тисячу документів система розібрала за 15 секунд, масштабуючи функції до 15 екземплярів, а вебсервер при цьому навантаження не відчув. Перехід з вбудованої бази на керований PostgreSQL прибрав блокування вебсервера, яке я знайшов у першій лабораторній. Наскрізні перевірки в хмарі допомогли знайти й виправити помилку в правах бази та проблему з телеметрією.",
  ),
];

const doc = new Document({
  creator: D.student.name,
  title: "Звіт до лабораторної роботи №2",
  styles: {
    default: { document: { run: { font: FONT, size: BODY }, paragraph: { spacing: { line: LINE, before: 0, after: 0 } } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: BODY, bold: true }, paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 120, line: LINE }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: BODY, bold: true }, paragraph: { alignment: AlignmentType.LEFT, spacing: { before: 240, after: 120, line: LINE }, keepNext: true, outlineLevel: 1 } },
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
