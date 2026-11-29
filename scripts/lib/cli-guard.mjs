// Перевірка аргументів командного рядка для службових скриптів (навантаження, метрики, профілі, звіти).
// Скрипти запускає розробник або CI, але шлях чи адреса з аргументу не повинні виводити за межі проєкту
// (SonarCloud: Path Traversal, SSRF). Шляхи — лише всередині робочого каталогу, адреси — лише локальні.
import { resolve, sep } from "node:path";

const ROOT = resolve(process.cwd());

/** Абсолютний шлях усередині робочого каталогу проєкту; інакше — помилка. */
export function safePath(input) {
  const full = resolve(ROOT, String(input));
  if (full !== ROOT && !full.startsWith(ROOT + sep)) {
    throw new Error(`Шлях поза каталогом проєкту: ${input}`);
  }
  return full;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Базова адреса http(s) локального застосунку (localhost, 127.0.0.1, ::1, *.localhost) без кінцевого «/». */
export function localUrl(input) {
  const url = new URL(String(input));
  const local = LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost");
  if (!local || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(`Дозволено лише локальну адресу застосунку: ${input}`);
  }
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/, "")}`;
}

/** Ідентифікатор процесу — лише додатне ціле число. */
export function safePid(input) {
  const pid = Number.parseInt(String(input ?? ""), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}
