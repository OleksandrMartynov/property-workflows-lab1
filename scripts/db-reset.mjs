// Видаляє локальну базу PGlite (типово .data/pglite). Наступний старт застосунку створить її знову з міграцій і сиду.
import { rmSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.PGLITE_DATA_DIR ?? join(process.cwd(), ".data", "pglite");
if (dir.includes("://")) {
  console.log(`Нічого видаляти: ${dir}`);
} else {
  rmSync(dir, { recursive: true, force: true });
  console.log(`Локальну базу видалено: ${dir}`);
}
