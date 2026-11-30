// Збірка Azure Functions (Лаб. 2): один бандл dist/index.js — наш код зі ../src (шлях @/…), SDK Azure, pg.
// Зовнішній лише @azure/functions-core: його дає рантайм Functions. Пакет розгортання без node_modules — менший і
// швидший холодний старт. Формат CommonJS: залежності (pg, SDK Azure) — CommonJS-модулі.
import { build } from "esbuild";
import { rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
const result = await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  tsconfig: "../tsconfig.json",
  external: ["@azure/functions-core", "pg-native"],
  // Спільний код із ../src шукає пакети й тут: збірка не залежить від того, що встановлено в корені проєкту.
  nodePaths: ["node_modules"],
  metafile: true,
  logLevel: "warning",
});
const bytes = Object.values(result.metafile.outputs).reduce((sum, o) => sum + o.bytes, 0);
console.log(JSON.stringify({ event: "functions.built", outfile: "dist/index.js", kb: Math.round(bytes / 1024) }));
