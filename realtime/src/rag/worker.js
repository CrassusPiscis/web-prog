import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { prepare } from "./telegram.js";
import { embed, encoder, generate } from "./models.js";

const { file, source, question } = workerData;
const db = new DatabaseSync(file);
const report = (data) => parentPort.postMessage(data);
async function index() {
  report({ stage: "cleaning" });
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(source));
  } catch {
    throw new Error("Некорректный JSON Telegram");
  }
  const { messages, chunks, stats } = prepare(data);
  report({ stage: "embedding", total: chunks.length });
  db.exec(
    "BEGIN IMMEDIATE; DELETE FROM chunks; DELETE FROM messages; DELETE FROM metadata",
  );
  const add = db.prepare("INSERT INTO messages VALUES (?,?,?,?)");
  for (const m of messages) add.run(m.id, m.author, m.date, m.text);
  const insert = db.prepare("INSERT INTO chunks VALUES (?,?,?)");
  let dimension;
  for (let i = 0; i < chunks.length; i += 16) {
    const batch = chunks.slice(i, i + 16);
    const vectors = await embed(batch.map((c) => c.quote));
    batch.forEach(({ id, quote }, j) => {
      dimension ??= vectors[j].length;
      if (vectors[j].length !== dimension)
        throw new Error("Изменилась размерность эмбеддингов");
      insert.run(id, quote, new Uint8Array(vectors[j].buffer));
    });
    report({ processed: i + batch.length });
  }
  report({ stage: "saving" });
  db.prepare("INSERT INTO metadata VALUES (?)").run(
    JSON.stringify({ ...stats, encoder }),
  );
  db.exec("COMMIT");
  report({ stage: "done", stats });
}

async function ask() {
  db.exec("BEGIN");
  const row = db.prepare("SELECT value FROM metadata").get();
  if (!row) throw new Error("Сначала администратор должен создать индекс");
  if (JSON.parse(row.value).encoder !== encoder)
    throw new Error("Модель изменилась. Повторите индексацию");
  const [q] = await embed([question]);
  const requestedId = question.match(/(?:\bID\s*[:#]?|№)\s*(\d+)/i)?.[1];
  const top = [];
  for (const { id, quote, vector } of db
    .prepare("SELECT * FROM chunks")
    .iterate()) {
    if (requestedId && id !== Number(requestedId)) continue;
    const v = new Float32Array(
      vector.buffer,
      vector.byteOffset,
      vector.byteLength / 4,
    );
    if (q.length !== v.length)
      throw new Error("Размерность изменилась. Повторите индексацию");
    let score = 0;
    for (let i = 0; i < q.length; i++) score += v[i] * q[i];
    if (
      (!requestedId && score < 0.45) ||
      (top.length === 6 && score <= top.at(-1).score)
    )
      continue;
    const previous = top.findIndex((c) => c.id === id);
    if (previous >= 0) {
      if (top[previous].score >= score) continue;
      top.splice(previous, 1);
    }
    top.push({ id, quote, score });
    top.sort((a, b) => b.score - a.score);
    if (top.length > 6) top.pop();
  }
  const lookup = db.prepare("SELECT author,date FROM messages WHERE id=?");
  const candidates = top.map(({ id, quote }) => ({
    id,
    quote,
    ...lookup.get(id),
  }));
  db.exec("COMMIT");
  const result = candidates.length
    ? await generate(question, candidates)
    : { ids: [] };
  const sources = candidates.filter((c) => result.ids?.includes(c.id));
  if (
    !sources.length ||
    result.ids.some((id) => !sources.some((c) => c.id === id))
  )
    return report({
      answer: "В переписке нет подтверждения по этому вопросу.",
      sources: [],
    });
  report({
    answer: result.answer || "Найдено похожее объявление.",
    missing: result.missing,
    sources,
  });
}

try {
  await (source ? index() : ask());
} catch (error) {
  report({ error: error.message });
} finally {
  db.close();
}
