import { Worker } from "node:worker_threads";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openIndex } from "../realtime/src/rag/store.js";

const directory = new URL("../realtime/data/", import.meta.url);
const file = fileURLToPath(new URL("rag.sqlite", directory));
const [action, ...args] = process.argv.slice(2);
if (
  !["index", "ask", "stats"].includes(action) ||
  (action !== "stats" && !args.length)
) {
  throw new Error(
    'Использование: node scripts/rag-local.mjs index "result.json" | ask "вопрос" | stats',
  );
}
await mkdir(directory, { recursive: true });
const db = openIndex(file);
const stats = db.prepare("SELECT value FROM metadata").get();
db.close();
if (action === "stats") {
  console.log(stats ? JSON.parse(stats.value) : "Индекс пуст");
} else {
  const data =
    action === "index"
      ? { source: await readFile(args[0]) }
      : { question: args.join(" ") };
  const worker = new Worker(
    new URL("../realtime/src/rag/worker.js", import.meta.url),
    { workerData: { file, ...data } },
  );
  let last = 0;
  let complete = false;
  worker.on("message", (message) => {
    if (message.error) {
      console.error(message.error);
      process.exitCode = 1;
    } else if (message.answer) {
      console.log(message.answer);
      if (message.missing) console.log("Не хватает данных —", message.missing);
      for (const s of message.sources)
        console.log("ID", s.id, s.author, s.date, "\n", s.quote);
      complete = true;
    } else if (message.stage || Date.now() - last > 30000) {
      console.log(new Date().toISOString(), message);
      last = Date.now();
      if (message.stage === "done") complete = true;
    }
  });
  worker.on("exit", (code) => {
    if (code || !complete) process.exitCode = 1;
  });
}
