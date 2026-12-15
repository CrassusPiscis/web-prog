import test from "node:test";
import assert from "node:assert/strict";
import { compose, speaker } from "../src/rag/participants.js";

const source = {
  id: 106,
  quote: "Журнальный столик, цвет венге. Робот-пылесос 10тр",
};
const previous = {
  bot: true,
  author: "Макс",
  text: "Робота-пылесоса продавали за 10 тысяч.",
  source,
};
const guest = (text) => ({ author: "demonstrate", text });
function fakeModel(t, outputs) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const messages = JSON.parse(options.body).messages;
    calls.push(JSON.parse(messages.at(-1).content));
    return Response.json({
      message: { content: JSON.stringify(outputs.shift()) },
    });
  });
  return calls;
}

test("A question about Docker is addressed to its author, without unrelated listings or prior chat", async (t) => {
  const calls = fakeModel(t, [
    { source: "none", text: "Соня, да, мы в Docker." },
  ]);
  const message = guest("Шо вы локальные модели и прям в докере сидите?");
  const reply = await compose(
    speaker("Соня", []),
    [previous, message],
    [source, { id: 239, quote: "Модель для кухни" }],
  );
  assert.deepEqual(reply, { text: "Да, мы в Docker." });
  assert.deepEqual(calls[0].replyTo, { ...message, kind: "user" });
  assert.deepEqual(calls[0].archive, {});
  assert.equal(calls[0].previous, undefined);
  assert.equal(calls[0].about.engine, "Ollama");
});

test("Names used to call the speaker are not echoed as the listener's name", async (t) => {
  const calls = fakeModel(t, [
    { text: "Лера, конечно!", source: "none" },
    { text: "Привет, Макс! Как дела?", source: "none" },
    { text: "Да, Соня, всё так.", source: "none" },
    { text: "Меня зовут Соня, а тебя?", source: "none" },
    { text: "Соня подсказала про торг.", source: "none" },
  ]);
  for (const [name, text] of [
    ["Лера", "Конечно!"],
    ["Макс", "Привет! Как дела?"],
    ["Соня", "Да, всё так."],
    ["Соня", "Меня зовут Соня, а тебя?"],
    ["Макс", "Соня подсказала про торг."],
  ]) {
    const msg = guest(name + ", ты здесь?");
    const result = await compose(speaker(msg.text, []), [msg], []);
    assert.equal(calls.at(-1).replyTo.text, "ты здесь?");
    assert.equal(result.text, text);
  }
});
test("A follow-up can use the previous source, but another bot never replies to itself", async (t) => {
  const calls = fakeModel(t, [
    { text: "Цвет венге.", source: "A" },
    { text: "Верно!", source: "none" },
  ]);
  const result = await compose(
    speaker("Лера", []),
    [previous, guest("Лера, а какого цвета?")],
    [source],
  );
  assert.equal(result.source.id, 106);
  assert.equal(calls[0].previous.author, "Макс");
  const person = speaker("Макс, что думаешь?", [previous], "Макс");
  assert.notEqual(person.name, "Макс");
  await compose(person, [previous], [source]);
  assert.equal(calls[1].replyTo.kind, "bot");
  assert.equal(calls[1].replyTo.author, "Макс");
  assert.equal(
    speaker("Соня, что думаешь о том, что сказал Макс?", []).name,
    "Соня",
  );
});
