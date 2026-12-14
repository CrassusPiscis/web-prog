import { saveTurn } from "./chat.js";
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { prepare } from "./prepare.js";
import { embed, embeddingModel, chatModel, nearest, answer } from "./models.js";

const { path, file, question, id, reply } = workerData;
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL;");
async function index() {
  let input;
  try {
    input = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Не удалось прочитать JSON. Выберите result.json одного чата.");
  }
  const { messages, chunks, stats } = prepare(input);
  const progress = (stage, processed) =>
    parentPort.postMessage({ stage, processed, total: chunks.length });
  progress("embedding", 0);
  db.exec("CREATE TEMP TABLE pending(id INTEGER, quote TEXT, vector BLOB)");
  const add = db.prepare("INSERT INTO pending VALUES (?,?,?)");
  const cache = new Map();
  for (let i = 0; i < chunks.length; i += 16) {
    const batch = chunks.slice(i, i + 16);
    const fresh = [...new Set(batch.map((c) => c.quote))].filter(
      (t) => !cache.has(t),
    );
    if (fresh.length) {
      const vectors = await embed(fresh);
      fresh.forEach((text, j) => cache.set(text, vectors[j]));
    }
    for (const c of batch)
      add.run(c.id, c.quote, new Uint8Array(cache.get(c.quote).buffer));
    progress("embedding", i + batch.length);
    if (cache.size > 2048) cache.clear();
  }
  progress("saving", chunks.length);
  const meta = {
    ...stats,
    id,
    embeddingModel,
    chatModel,
    dimensions:
      db.prepare("SELECT length(vector) AS n FROM pending LIMIT 1").get().n / 4,
  };
  db.exec(
    "BEGIN IMMEDIATE; DROP TABLE IF EXISTS turns; DELETE FROM chunks; DELETE FROM messages; DELETE FROM summary;",
  );
  try {
    const insert = db.prepare("INSERT INTO messages VALUES (?,?,?,?)");
    for (const m of messages) insert.run(m.id, m.author, m.date, m.raw);
    db.exec("INSERT INTO chunks SELECT * FROM pending");
    db.prepare("INSERT INTO summary VALUES (?)").run(JSON.stringify(meta));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return meta;
}

async function ask() {
  const summary = JSON.parse(
    db.prepare("SELECT meta FROM summary").get()?.meta || "null",
  );
  if (!summary) throw Error("Сначала проиндексируйте историю чата.");
  if (reply) {
    const rows = db
      .prepare(
        "SELECT m.id,m.author,m.date,c.quote FROM messages m JOIN chunks c ON c.id=m.id WHERE m.id=? LIMIT 6",
      )
      .all(reply);
    if (!rows.length) throw Error("Нет текста для ответа по этому сообщению.");
    return { ...(await answer(question, rows)), model: chatModel };
  }
  const [query] = await embed(
    [
      "Instruct: Find Telegram marketplace listings that answer the question.\nQuery: " +
        question,
    ],
    summary.embeddingModel,
  );
  const rows = db
    .prepare(
      "SELECT m.id, m.author, m.date, c.quote, c.vector FROM chunks c JOIN messages m ON m.id=c.id",
    )
    .iterate();
  const hits = nearest(rows, query);
  return { ...(await answer(question, hits)), model: chatModel };
}
let response;
try {
  let result;
  if (file) result = await index();
  else {
    result = {
      ...(await ask()),
      question,
      reply: reply ?? null,
      date: new Date().toISOString(),
    };
    saveTurn(db, result);
  }
  response = { result };
} catch (error) {
  response = { error: error.message };
} finally {
  db.close();
}
// A client can request the archive immediately on receiving the completion event.
parentPort.postMessage(response);
