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
  // Commit each batch independently. Only publish the complete index.
  db.exec(
    "CREATE TABLE IF NOT EXISTS pending_vectors(model TEXT, quote TEXT, vector BLOB, PRIMARY KEY(model,quote))",
  );
  const cached = db.prepare(
    "SELECT length(vector) AS bytes FROM pending_vectors WHERE model=? AND quote=?",
  );
  const save = db.prepare(
    "INSERT OR REPLACE INTO pending_vectors VALUES(?,?,?)",
  );
  const counts = new Map();
  for (const { quote } of chunks)
    counts.set(quote, (counts.get(quote) || 0) + 1);
  let processed = 0,
    dimension;
  const remaining = [];
  for (const [quote, count] of counts) {
    const row = cached.get(encoder, quote);
    if (row) {
      dimension ??= row.bytes / 4;
      if (dimension !== row.bytes / 4)
        throw new Error("Повреждён кеш векторов");
      processed += count;
    } else remaining.push(quote);
  }
  report({ processed });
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
      save.run(encoder, quote, new Uint8Array(vectors[j].buffer));
      processed += counts.get(quote);
    });
    db.exec("COMMIT");
    report({ processed });
  }
  report({ stage: "saving" });
  db.exec(
    "BEGIN IMMEDIATE; DELETE FROM chunks; DELETE FROM messages; DELETE FROM metadata",
  );
  const add = db.prepare("INSERT INTO messages VALUES (?,?,?,?)");
  for (const m of messages) add.run(m.id, m.author, m.date, m.text);
  const insert = db.prepare(
    "INSERT INTO chunks SELECT ?,quote,vector FROM pending_vectors WHERE model=? AND quote=?",
  );
  for (const { id, quote } of chunks) {
    if (insert.run(id, encoder, quote).changes !== 1)
      throw new Error("Неполный индекс");
  }
  db.exec("DELETE FROM pending_vectors");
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
  const wantsPrice = /сколько|цен[ауые]|стоимост|стоит|поч[её]м/i.test(
    question,
  );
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
    if (!requestedId && score < 0.45) continue;
    if (wantsPrice && !requestedId) {
      // A buyer asking the same question often outranks actual offers.
      const buyer =
        /кто.{0,18}прода[её]т|куплю|хочу купить|ищу|у кого есть/i.test(quote);
      const offer = /прода[юм]|прода[её]тся|отдам|прода[жт]/i.test(quote);
      const price =
        /(?:за|цена|стоимость)\s*[:—-]?\s*\d+|\d\s*(?:[₽р]|тыс|к(?:\s|$))|(?:^|\s)\d{3,6}(?:\s|[.,!]|$)/i.test(
          quote,
        );
      if (buyer) score -= 0.2;
      if (price) score += 0.16;
      if (offer) score += 0.06;
    }
    if (top.length === 6 && score <= top.at(-1).score) continue;
    const key = quote.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const previous = top.findIndex((c) => c.id === id || c.key === key);
    if (previous >= 0) {
      if (top[previous].score >= score) continue;
      top.splice(previous, 1);
    }
    top.push({ id, quote, score, key });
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
  // Do not display invented numbers. Fall back to the original evidence.
  const numbers = new Set(
    sources.flatMap((s) => [String(s.id), ...(s.quote.match(/\d+/g) || [])]),
  );
  const unsupported = (result.answer.match(/\d+/g) || []).some(
    (n) => !numbers.has(n),
  );
  if (wantsPrice && unsupported) {
    const prices = sources.flatMap(({ id, quote }) => {
      const match = quote.match(
        /(?:цена|за|стоимость)\s*[:—-]?\s*\d[\d ]*(?:тысяч|тыс|рублей|рубля|руб|₽|rubles|р)?/i,
      );
      return match ? [`ID ${id} — «${match[0].trim()}»`] : [];
    });
    return report({
      answer: prices.length
        ? "Цены в формулировках продавцов — " + prices.join(", ") + "."
        : "Проверьте формулировки продавцов в цитатах ниже.",
      missing: result.missing,
      sources,
    });
  }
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
