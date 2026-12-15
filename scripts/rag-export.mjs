import { readFile, writeFile, mkdir } from "node:fs/promises";
import { prepare } from "../realtime/src/rag/prepare.js";

const path = process.argv[2];
if (!path) throw new Error("Укажите путь к result.json");
const source = JSON.parse(
  (await readFile(path, "utf8")).replace(/^\uFEFF/, ""),
);
const { stats, chunks } = prepare(source);
const groups = Object.groupBy(chunks, (c) => c.id);
console.log({
  method: "baseline (без BGE-M3)",
  ...stats,
  splitMessages: Object.values(groups).filter((g) => g.length > 1).length,
});
if (process.argv.includes("--demo")) {
  const demo = {
    name: stats.chat + " (демо)",
    messages: source.messages.filter((m) =>
      [40238, 41077, 41115, 41199].includes(m.id),
    ),
  };
  console.log(prepare(demo).stats);
  const dir = new URL("../realtime/data/", import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL("demo.json", dir), JSON.stringify(demo));
}
