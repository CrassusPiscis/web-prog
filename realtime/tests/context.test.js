import { test } from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../src/rag/prepare.js";
import { relationships } from "../src/rag/context.js";

function links(...lines) {
  const messages = lines.map(([text, from_id, seconds, reply_to_message_id], i) => ({
    text, from_id, from: "Иван", type: "message", id: i+1,
    date_unixtime: 1700000000 + seconds, reply_to_message_id,
  }));
  return relationships(prepare({ messages }).messages);
}
const item = ["Продам холодильник", "a", 0];
test("Two consecutive seller details within two minutes", () => {
  assert.deepEqual(links(item, ["Цена 15 000 рублей","a",120], ["Возможен торг","a",130]), [
    { id: 2, root: 1, parent: 1, kind: "next" },
    { id: 3, root: 1, parent: 2, kind: "next" },
  ]);
});
test("Separate people, products, stale prices and unrelated replies", () => {
  for (const line of [["4500","b",1], ["4500","a",121], ["Продам стул 800","a",1],
    ["4500","a",1,999], ["Куплю за 3000","a",1], ["89991234567","a",1]]) {
    assert.deepEqual(links(item, line), []);
  }
  assert.deepEqual(links(["Чехол за 60 рублей","a",0],["199 рублей","a",1]), []);
});
test("Explicit seller replies bypass the time limit, buyer offers are excluded", () => {
  const rows = links(item, ["Отдам 1000","b",1,1], ["Почём?","c",3,1],
    ["4500","a",7200,3], ["Цена 4000","a",10000,1]);
  assert.deepEqual(rows.filter(r => r.kind === "reply").map(r => r.id), [4,5]);
  assert.equal(rows.find(r => r.id === 2)?.kind, "comment");
});
