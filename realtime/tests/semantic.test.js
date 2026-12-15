import test from "node:test";
import assert from "node:assert/strict";
import { planSplit, semanticChunks, mergeRelated } from "../src/rag/semantic.js";
import { prepare } from "../src/rag/prepare.js";
import { relationships, withDetails } from "../src/rag/context.js";

function sample(...texts) {
  return prepare({ messages: texts.map((text, i) => ({
    id: i+1, type:"message", text, from_id:"a", date_unixtime:1700000000+i
  })) });
}
test("Semantic boundary separates different items and keeps price with each", () => {
  const { messages, chunks } = sample("Продам холодильник. Цена 15000 рублей. Также продаю велосипед. Цена 8000 рублей.");
  const { plans } = planSplit(messages);
  const result = semanticChunks(chunks, plans, key => key.includes("велосипед") ? [0,1] : [1,0]);
  assert.deepEqual(result.chunks.map(x=>x.quote), [
    "Продам холодильник. Цена 15000 рублей.", "Также продаю велосипед. Цена 8000 рублей."
  ]);
  assert.equal(semanticChunks(chunks, plans, () => [1,0]).chunks.length, 1);
});
test("A single long topic uses bounded Unicode fallback with overlap", () => {
  const { messages, chunks } = sample("Плотный материал и удобный крой. ".repeat(60));
  const { plans } = planSplit(messages);
  const result = semanticChunks(chunks, plans, () => [1,0]);
  assert.equal(result.boundaries, 0);
  assert.deepEqual(result.chunks, chunks);
  assert.ok(result.chunks.every(r => Array.from(r.quote).length <= 700));
});
test("Merging depends on meaning and preserves two original citations", () => {
  const { messages, chunks } = sample("Продам холодильник", "Холодильник хорошо работает");
  const links = [];
  assert.equal(mergeRelated(chunks, messages, links, q=>q.startsWith("Продам")?[1,0]:[0,1]).merged, 0);
  const result = mergeRelated(chunks, messages, links, q=>q.startsWith("Продам")?[1,0]:[0.8,0.6]);
  assert.equal(result.chunks.length, 1);
  assert.equal(links[0].kind, "semantic");
  const hit = withDetails(result.chunks[0], new Map([[1,[{id:2,quote:messages[1].raw}]]]));
  assert.equal(hit.quote, messages[0].raw);
  assert.equal(hit.followups[0].id, 2);
});
test("High similarity cannot join different sellers, new listings or distant messages", () => {
  for (const option of ["sender", "time", "offer"]) {
    const { messages, chunks } = sample("Продам стол", option === "offer" ? "Продам стул" : "Стол в идеальном состоянии");
    if (option === "sender") messages[1].sender = "b";
    if (option === "time") messages[1].time += 125000;
    const result = mergeRelated(chunks, messages, relationships(messages), q=>q.startsWith("Продам стол")?[1,0]:[0.8,0.6]);
    assert.equal(result.merged, 0);
  }
});

test("A common bot header and two distinct priced items do not imply a continuation", () => {
  for (const texts of [
    ["Тип сделки: #продам Контакт: А Стол", "Тип сделки: #продам Контакт: Б Шкаф"],
    ["Продам полку 300р", "И полка другого размера за 500р"],
  ]) {
    const { messages, chunks } = sample(...texts);
    const result = mergeRelated(chunks, messages, [], q=>q===texts[0]?[1,0]:[0.9,0.436]);
    assert.equal(result.merged, 0);
  }
});
