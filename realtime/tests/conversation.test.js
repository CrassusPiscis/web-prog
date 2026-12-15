import { pricesMatch } from "../src/rag/participants.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Room } from "../src/rag/chat.js";
import { Conversation } from "../src/rag/conversation.js";
import {
  listings,
  lookup,
  compose,
  speaker,
  responders,
} from "../src/rag/participants.js";

const from = (id, text) => ({ id, text, date: "2025-08-15", type: "message" });
const catalog = listings({
  messages: [
    from(106, "Журнальный столик, венге, 8000 рублей. +7 (999) 555-22-11"),
    from(107, "Журнальный столик, венге, 8000 рублей. https://example.com"),
    from(110, "ВАЗ 2114 2009, цена 50 тысяч"),
  ],
});
async function until(f) {
  for (let i = 0; i < 150; i++) {
    if (f()) return;
    await wait(5);
  }
  assert.fail("Timed out waiting for room");
}
function fixture(t, respond, timing = {}) {
  const dir = mkdtempSync(join(tmpdir(), "conversation-"));
  const room = new Room(dir);
  const items = [],
    typing = [];
  const chat = new Conversation(
    room,
    (post) => items.push(post),
    (name) => typing.push(name),
    {
      catalog,
      respond,
      timing: {
        first: 6,
        pause: 10,
        follow: 5,
        typing: 1,
        reply: 1,
        ...timing,
      },
    },
  );
  t.after(() => {
    chat.close();
    room.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function post(text) {
    const item = room.post({ owner: "abc", username: "Guest" }, text);
    chat.receive(item);
    return item;
  }
  return { chat, room, items, typing, post };
}
test("market lookup handles variations, deduplicates, masks contacts and keeps the previous source", () => {
  assert.equal(catalog.length, 2);
  assert.doesNotMatch(catalog[0].quote, /999|http/);
  assert.equal(
    lookup(catalog, "А сколько стоит журнальный столик?")[0].id,
    106,
  );
  assert.equal(lookup(catalog, "И какого цвета?", catalog[0])[0].id, 106);
  assert.equal(lookup(catalog, "ВАЗ 2114 2009")[0].id, 110);
  assert.deepEqual(lookup(catalog, "Продаётся телескоп?"), []);
});
test("one marked greeting per participant across two tabs, with persisted attribution", async (t) => {
  const { chat, room, items, typing } = fixture(t, compose, { first: 1000 });
  room.post({ owner: "abc", username: "A" }, "Всем приуэт");
  chat.watch(1, true);
  chat.watch(2, true);
  await until(() => items.length === 3);
  assert.deepEqual(items.map((i) => i.author).sort(), ["Лера", "Макс", "Соня"]);
  assert.ok(items.every((i) => i.bot && i.replyTo.id === 1));
  assert.deepEqual(
    typing.filter(Boolean),
    items.map((i) => i.author),
  );
  assert.equal(items[0].bot, true);
  assert.equal(items[0].replyTo.id, 1);
  assert.equal(typing.at(-1), null);
  const recent = room.recent("abc");
  assert.equal(recent[0].mine, 1);
  assert.equal(recent[1].mine, 0);
  assert.deepEqual(recent[1], { ...items[0], mine: 0 });
  assert.equal(speaker("Макс, привет", recent).name, "Макс");
});
test("one conversation per room stops after three pairs and resumes on user input", async (t) => {
  const { chat, items, post } = fixture(t, async () => ({ text: "ответ" }));
  chat.watch(1, true);
  chat.watch(2, true);
  await until(() => items.length >= 6);
  await wait(45);
  assert.equal(items.length, 6);
  for (let i = 1; i < 6; i += 2) {
    assert.notEqual(items[i].author, items[i - 1].author);
    assert.equal(items[i].replyTo.id, items[i - 1].id);
  }
  chat.watch(1, false);
  chat.watch(2, false);
  const human = post("Максим, привет!");
  await until(() => items.length === 7);
  assert.equal(items[6].replyTo.id, human.id);
  await wait(40);
  assert.equal(items.length, 7);
});
test("human input preempts an idle model request and leaving cancels background posts", async (t) => {
  let started = false;
  const { chat, items, post } = fixture(t, async (p, history, data, signal) => {
    if (!history.at(-1).bot) return { text: "Привет!" };
    started = true;
    await new Promise((resolve) =>
      signal.addEventListener("abort", resolve, { once: true }),
    );
    return { text: "stale" };
  });
  chat.watch(1, true);
  await until(() => started);
  const target = post("привет");
  chat.watch(1, false);
  await until(() => items.length === 2);
  assert.equal(items.at(-1).replyTo.id, target.id);
  assert.equal(items.at(-1).text, "Привет!");
  await wait(50);
  assert.equal(items.length, 2);
});

test("Reject unrelated prices and accept equivalent formats in public replies", () => {
  const listing = "ВАЗ 2114 2009 года Цена 50 тысяч";
  assert.equal(pricesMatch("Просили 8 тысяч рублей", listing), false);
  assert.equal(pricesMatch("Просили 50 000 ₽", listing), true);
  assert.equal(pricesMatch("Цена 8000 рублей", "Столик 8тр"), true);
  assert.equal(pricesMatch("30 тысяч", "30.000р"), true);
  assert.equal(pricesMatch("8 тр"), false);
  assert.equal(pricesMatch("В описании нет пробега", listing), true);
});

test("A list of names, a single addressee and an open call have different audiences", () => {
  const names = (text) => responders(text, []).map((p) => p.name);
  assert.deepEqual(names("Максим, ты кто?"), ["Макс"]);
  assert.deepEqual(names("А Лера?"), ["Лера"]);
  assert.deepEqual(names("А что Лер ты продаешь?"), ["Лера"]);
  assert.deepEqual(names("Сонь, что там говорил Макс?"), ["Соня"]);
  assert.deepEqual(names("Лера и Максим, вы тут?"), ["Лера", "Макс"]);
  assert.deepEqual(names("Здаров ребят, вы тут все модели ии??").sort(), [
    "Лера",
    "Макс",
    "Соня",
  ]);
  assert.equal(names("Кто-нибудь тут есть?").length, 2);
});
test("A new question interrupts later responses but keeps the original attribution", async (t) => {
  let pending = false;
  const { chat, items, post } = fixture(
    t,
    async (p, history, catalog, signal, earlier) => {
      if (earlier.length) {
        assert.equal(earlier[0].text, "привет");
        pending = true;
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
        return { text: "stale" };
      }
      return { text: history.at(-1).text === "ребята" ? "привет" : "я Макс" };
    },
    { first: 2000 },
  );
  chat.watch(1, true);
  const first = post("ребята");
  await until(() => pending);
  const next = post("Максим, ты кто?");
  await until(() => items.length === 2);
  assert.deepEqual(
    items.map((i) => i.replyTo.id),
    [first.id, next.id],
  );
  assert.equal(items[1].author, "Макс");
  assert.equal(items[1].text, "я Макс");
});
test("Later replies see the discussion while still answering the human", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const messages = JSON.parse(options.body).messages;
    seen.push(JSON.parse(messages.at(-1).content));
    return Response.json({
      message: {
        content: JSON.stringify({
          text: "ответ " + seen.length,
          source: "none",
        }),
      },
    });
  });
  const { post, items } = fixture(t, (...args) => compose(...args.slice(0, 5)));
  const question = post("Ребят, как прошла сессия?");
  await until(() => items.length === 3);
  assert.deepEqual(
    seen.map((c) => c.reactions?.map((r) => r.text) ?? []),
    [[], ["ответ 1"], ["ответ 1", "ответ 2"]],
  );
  assert.ok(seen.every((c) => c.replyTo.text === question.text));
  assert.ok(items.every((i) => i.replyTo.id === question.id));
});
test("No fake dorm biography, seller ownership or deal", async (t) => {
  const { items, post } = fixture(t, compose);
  post("Здаров ребят, вы тут все модели ии??");
  await until(() => items.length === 3);
  assert.match(items[0].text, /ИИ/);
  assert.match(items[1].text, /модель на троих одна/);
  post("Максим, ты кто?");
  await until(() => items.length === 4);
  assert.match(items[3].text, /Макс.+ИИ/);
  post("А что Лер ты продаешь?");
  await until(() => items.length === 5);
  assert.equal(items[4].source, undefined);
  assert.match(items[4].text, /ничего/);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      message: {
        content: JSON.stringify({ source: "none", text: "ну давай, забирай" }),
      },
    }),
  );
  post("Я у тебя за 2500 возьму кальян");
  await until(() => items.length === 6);
  assert.doesNotMatch(items[5].text, /давай|забирай/);
});

test("One inference drafts a social round and sends only attributed, cleaned lines", async (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    requests++;
    const { format } = JSON.parse(options.body);
    assert.deepEqual(format.required.slice().sort(), ["Лера", "Макс", "Соня"]);
    return Response.json({
      message: {
        content: JSON.stringify({
          Лера: "суши)",
          Макс: "пицца",
          Соня: "давайте и то и то}",
        }),
      },
    });
  });
  const { post, items } = fixture(t, compose);
  const question = post("Ребят, пицца или суши?");
  await until(() => items.length === 3);
  assert.equal(requests, 1);
  assert.deepEqual(Object.fromEntries(items.map((m) => [m.author, m.text])), {
    Лера: "суши)",
    Макс: "пицца",
    Соня: "давайте и то и то",
  });
  assert.ok(items.every((m) => !m.drafts && m.replyTo.id === question.id));
});
