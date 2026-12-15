import { test } from "node:test";
import assert from "node:assert/strict";
import { nearest } from "../src/rag/models.js";
import { lookup } from "../src/rag/participants.js";
import { tradeIntent, tradeScore } from "../src/rag/trade.js";

function row(quote, id, similarity = 1) {
  const v = new Float32Array([similarity, Math.sqrt(1 - similarity ** 2)]);
  return { id, quote, date: "2026-01-01", vector: new Uint8Array(v.buffer) };
}

const buyers = ["Куплю холодильник", "Купим холодильник", "Хочу купить холодильник",
  "Ищу холодильник до 5000 руб", "Нужен холодильник. Кто продаёт?",
  "У кого-нибудь есть холодильник на продажу?", "Кто готов продать холодильник?"]
  .map((q, i) => row(q, i));
const seller = row("Продам холодильник за 4500 рублей", 42, 0.78);

test("Buyer queries filter demand before selecting top six in archive and room", () => {
  const rows = [...buyers, row("ПРОДАНО! Продам холодильник", 30), seller];
  for (const q of ["куплю холодильник", "хочу купить холодильник", "Кто продаёт холодильник?", "Ищу холодильник"]) {
    assert.deepEqual(nearest(rows, [1,0], q).map(x=>x.id), [42]);
    assert.deepEqual(lookup(rows, q).map(x=>x.id), [42]);
  }
});

test("An explicit search for buyers keeps demand; no sellers means no matches", () => {
  assert.deepEqual(nearest(buyers, [1,0], "куплю холодильник"), []);
  const hits = nearest([buyers[0], seller], [1,0], "Кто хочет купить холодильник?");
  assert.deepEqual(hits.map(h=>h.id), [0]);
  assert.equal(tradeIntent("Холодильник Samsung"), null);
  assert.equal(tradeScore("sellers", "Холодильник 4500 ₽") > 0, true);
  assert.equal(tradeScore("sellers", "Куплю холодильник за 4500 ₽"), null);
});
