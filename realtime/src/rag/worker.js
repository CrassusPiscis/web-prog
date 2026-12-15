import { planSplit, semanticChunks, mergeRelated } from "./semantic.js";
import { relationships, saveLinks, readLinks, withDetails } from "./context.js";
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
  const { messages, chunks: original, stats } = prepare(input);
  // Commit each batch independently. Only publish the complete index.
  db.exec(
    "CREATE TABLE IF NOT EXISTS pending_vectors(model TEXT, quote TEXT, vector BLOB, PRIMARY KEY(model,quote))",
  );
  const current = JSON.parse(
    db.prepare("SELECT meta FROM summary").get()?.meta || "null",
  );
  // Reuse only this account's vectors from the same embedding model.
  if (current?.embeddingModel === embeddingModel) {
    db.prepare(
      "INSERT OR IGNORE INTO pending_vectors SELECT ?,quote,vector FROM chunks",
    ).run(embeddingModel);
  }
  const cached = db.prepare(
    "SELECT length(vector) AS bytes FROM pending_vectors WHERE model=? AND quote=?",
  );
  const save = db.prepare(
    "INSERT OR REPLACE INTO pending_vectors VALUES(?,?,?)",
  );
  let dimension;
  async function ensure(chunks, stage) {
    const progress = processed => parentPort.postMessage({ stage, processed, total: chunks.length });
    const counts = new Map();
    for (const { quote } of chunks)
      counts.set(quote, (counts.get(quote) || 0) + 1);
    let processed = 0;
    const remaining = [];
    for (const [quote, count] of counts) {
      const row = cached.get(embeddingModel, quote);
      if (row) {
        dimension ??= row.bytes / 4;
        if (dimension !== row.bytes / 4)
          throw new Error("Повреждён кеш векторов");
        processed += count;
      } else remaining.push(quote);
    }
    progress(processed);
    remaining.sort((a, b) => a.length - b.length);
    for (let i = 0; i < remaining.length; i += 16) {
      const batch = remaining.slice(i, i + 16);
      let vectors;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          vectors = await embed(batch);
          break;
        } catch (error) {
          if (attempt === 2) throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, 1000 * (attempt + 1)),
          );
        }
      }
      db.exec("BEGIN IMMEDIATE");
      batch.forEach((quote, j) => {
        dimension ??= vectors[j].length;
        if (dimension !== vectors[j].length)
          throw new Error("Изменилась размерность эмбеддингов");
        save.run(embeddingModel, quote, new Uint8Array(vectors[j].buffer));
        processed += counts.get(quote);
      });
      db.exec("COMMIT");
      progress(processed);
    }
  }
  const lookup = db.prepare("SELECT vector FROM pending_vectors WHERE model=? AND quote=?");
  const vectorFor = quote => {
    const { vector } = lookup.get(embeddingModel, quote);
    return new Float32Array(vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength));
  };
  const { plans, probes } = planSplit(messages);
  if (probes.size) await ensure(Array.from(probes, quote => ({ quote })), "splitting");
  const split = semanticChunks(original, plans, vectorFor);
  await ensure(split.chunks, "embedding");
  const links = relationships(messages);
  const { chunks, merged, semantic } = mergeRelated(split.chunks, messages, links, vectorFor);
  if (merged) await ensure(chunks, "merging");
  parentPort.postMessage({ stage: "saving", processed: chunks.length, total: chunks.length });
  const meta = {
    ...stats,
    splitter: "hybrid-v1",
    baselineChunks: original.length,
    boundaries: split.boundaries,
    splitMessages: split.splitMessages,
    merged, semantic, chunks: chunks.length,
    id,
    embeddingModel,
    chatModel,
    dimensions: dimension,
  };
  db.exec(
    "BEGIN IMMEDIATE; DROP TABLE IF EXISTS turns; DELETE FROM chunks; DELETE FROM messages; DELETE FROM summary;",
  );
  try {
    const addMessage = db.prepare("INSERT INTO messages VALUES (?,?,?,?)");
    for (const m of messages) addMessage.run(m.id, m.author, m.date, m.raw);
    saveLinks(db, messages, links);
    const insert = db.prepare(
      "INSERT INTO chunks SELECT ?,quote,vector FROM pending_vectors WHERE model=? AND quote=?",
    );
    for (const { id, quote } of chunks) {
      if (insert.run(id, embeddingModel, quote).changes !== 1)
        throw new Error("Неполный индекс");
    }
    db.exec("DELETE FROM pending_vectors");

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
  const explicitId = question.match(/(?:\bID\s*[:#]?|№)\s*(\d+)/i)?.[1];
  const target = reply ?? (explicitId ? Number(explicitId) : null);
  const { roots, details } = readLinks(db);
  if (target !== null) {
    const rows = db
      .prepare(
        "SELECT m.id,m.author,m.date,c.quote FROM messages m JOIN chunks c ON c.id=m.id WHERE m.id=? LIMIT 6",
      )
      .all(roots.get(target) ?? target);
    if (rows.length) rows[0] = withDetails(rows[0], details, target);
    if (!rows.length && reply)
      throw Error("Нет текста для ответа по этому сообщению.");
    return { ...(await answer(question, rows)), model: chatModel };
  }
  const prompt = summary.embeddingModel.startsWith("qwen3-embedding")
    ? "Instruct: Find Telegram marketplace listings that answer the question.\nQuery: " +
      question
    : question;
  const [query] = await embed([prompt], summary.embeddingModel);
  const rows = db
    .prepare(
      "SELECT m.id, m.author, m.date, c.quote, c.vector FROM chunks c JOIN messages m ON m.id=c.id",
    )
    .iterate();
  const hits = nearest(rows, query, question, { roots, details });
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
