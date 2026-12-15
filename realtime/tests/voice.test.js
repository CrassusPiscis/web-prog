import test from "node:test";
import assert from "node:assert/strict";
import { compose, speaker, opener } from "../src/rag/participants.js";

const guest = (text, author = "guest") => ({ text, author });
const person = (name) => speaker(name, []);
const first = guest("Макс, завтра сдаю лабу");
const second = {
  bot: true,
  author: "Макс",
  text: "сайт хоть запускал?",
  replyTo: first,
  date: "2026-01-01T10:00:00Z",
};

test("The same participant answers a recent follow-up unless called by another name", () => {
  const third = guest("не, а надо было?))");
  assert.equal(speaker(third.text, [first, second, third]).name, "Макс");
  for (const [text, who] of [
    ["Лер, а ты?", "Лера"],
    ["Сонь, а ты?", "Соня"],
  ]) {
    assert.equal(speaker(text, [first, second, guest(text)]).name, who);
  }
  const other = guest("не, а надо было?))", "another");
  assert.notEqual(speaker(other.text, [first, second, other]).name, "Макс");
  const late = { ...third, date: "2026-01-01T10:10:00Z" };
  assert.notEqual(speaker(late.text, [first, second, late]).name, "Макс");
});

test("Greetings are not a sales pitch and avoid immediate repeats", async () => {
  for (const name of ["Лера", "Макс", "Соня"]) {
    const before = await compose(person(name), [guest("Всем приуэт")], []);
    const next = await compose(
      person(name),
      [{ ...before, author: name, bot: true }, guest(name + ", привет!")],
      [],
    );
    assert.notEqual(before.text, next.text);
    assert.doesNotMatch(
      before.text + " " + next.text,
      /куп|прод|ищешь|барахол|присматр/iu,
    );
    const a = opener([], [], true, person(name));
    assert.notEqual(opener([], [a], true, person(name)).text, a.text);
  }
});

test("Casual conversation keeps the user's exchange and avoids irrelevant product matches", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const body = JSON.parse(options.body);
    calls.push(JSON.parse(body.messages.at(-1).content));
    return Response.json({
      message: {
        content: JSON.stringify({
          source: "none",
          text: "ну я бы на всякий случай проверил)",
        }),
      },
    });
  });
  const distractor = [{ id: 23, quote: "Пропали вилки в общаге" }];
  await compose(
    person("Макс"),
    [first, second, guest("не, а надо было?))")],
    distractor,
  );
  assert.equal(calls[0].previous.text, second.text);
  assert.equal(calls[0].previous.inReplyTo, first.text);
  const result = await compose(
    person("Соня"),
    [guest("почему в общаге пропали вилки?")],
    distractor,
  );
  assert.deepEqual(calls[1].archive, {});
  assert.equal(result.source, undefined);
  assert.ok(result.text.startsWith("ну "));
});

test("Clean stray model delimiters without damaging code or smileys", async (t) => {
  const replies = ["держись там))}", "пример {текст}"];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      message: {
        content: JSON.stringify({ source: "none", text: replies.shift() }),
      },
    }),
  );
  const respond = () => compose(person("Лера"), [guest("как оно?")], []);
  assert.equal((await respond()).text, "держись там))");
  assert.equal((await respond()).text, "пример {текст}");
});
