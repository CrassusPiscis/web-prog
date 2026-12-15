// Run with Node 24+ and OLLAMA_URL. Both snapshots are read-only.
import { DatabaseSync } from "node:sqlite";
import { embed, nearest } from "../realtime/src/rag/models.js";
import { readLinks } from "../realtime/src/rag/context.js";

const cases = [
  [119, "Патч-корд за 13 рублей за метр"],
  [1485, "Налобный фонарь за 500 рублей"],
  [1686, "Холодильник и электрочайник с мультиваркой"],
  [6517, "Продам роутер за 500 рублей"],
  [23387, "Новый внешний накопитель Samsung T5 на 500 ГБ"],
  [23959, "Монитор Samsung вместе с кабелем HDMI за 6000"],
  [27769, "Холодильник за 4500, цену сообщили в ответе"],
  [39402, "Женский деловой костюм с пиджаком, брюками и белой рубашкой"],
  [40238, "Ноутбук Huawei Matebook D14 2022 NBD-WDH9"],
  [41077, "Чайник за 249 рублей"],
];
const paths = process.argv.slice(2);
if (paths.length !== 2) throw Error("Укажите две SQLite-базы: до и после");
const vectors = await embed(cases.map(([, query]) => query), "bge-m3");
for (const path of paths) {
  const db = new DatabaseSync(path, { readOnly: true });
  const meta = JSON.parse(db.prepare("SELECT meta FROM summary").get().meta);
  if (meta.embeddingModel !== "bge-m3") throw Error("Expected bge-m3");
  const links = readLinks(db);
  const query = db.prepare("SELECT m.id,m.author,m.date,c.quote,c.vector FROM chunks c JOIN messages m ON m.id=c.id");
  const ranks = cases.map(([target, question], i) => {
    if (!db.prepare("SELECT 1 FROM messages WHERE id=?").get(target)) throw Error("Missing " + target);
    const hits = nearest(query.iterate(), vectors[i], question, links);
    const rank = hits.findIndex(x => x.id === target || x.followups?.some(f => f.id === target)) + 1;
    console.log(target, rank || "-", hits.map(x => x.id).join(","));
    return rank;
  });
  const mean = fn => ranks.reduce((s, r) => s + fn(r), 0) / ranks.length;
  const metrics = { chunks: meta.chunks, mrr6: mean(r => r ? 1/r : 0) };
  for (const k of [1, 3, 6]) {
    const recall = mean(r => Number(r > 0 && r <= k));
    metrics["precision"+k] = recall/k;
    metrics["recall"+k] = recall;
    metrics["f1_"+k] = 2*recall/(1+k);
  }
  console.log(metrics);
  db.close();
}
