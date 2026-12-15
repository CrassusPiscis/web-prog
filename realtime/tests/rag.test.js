import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepare, splitText } from "../src/rag/prepare.js";
import { grounded, nearest, verifiedAnswer } from "../src/rag/models.js";
import { RagQueue } from "../src/rag/queue.js";

const msg = {
  id: 31,
  type: "message",
  from: "Мария",
  date: "2025-08-20T14:00:00+03:00",
  text: ["Стол ", { type: "bold", text: "белый" }, "\n  500 ₽"],
};
test("Telegram entities, original metadata, empty media, duplicates and service messages", () => {
  const { messages, chunks, stats } = prepare({
    messages: [
      msg,
      msg,
      { ...msg, id: 32, text: "" },
      { ...msg, id: 33, type: "service" },
      { ...msg, id: 34, text: "@example https://example.org" },
    ],
  });
  assert.equal(messages[0].raw, "Стол белый\n  500 ₽");
  assert.equal(messages[0].date, "2025-08-20T11:00:00.000Z");
  assert.equal(messages[0].author, "Мария");
  assert.deepEqual(chunks, [{ id: 31, quote: "Стол белый 500 ₽" }]);
  assert.equal(stats.duplicates, 1);
  assert.equal(stats.skipped, 3);
  assert.throws(() => prepare({ messages: [] }), /нет текстовых/);
});
test("long listings retain overlap without mixing authors", () => {
  const text = "Детская коляска в отличном состоянии. ".repeat(60);
  const c = splitText(text);
  assert.ok(
    c.length > 2 && c.every((x) => x.length <= 800 && text.includes(x)),
  );
  for (let i = 1; i < c.length; i++)
    assert.ok(c[i - 1].includes(c[i].slice(0, 80)));
});
test("cosine ranking deduplicates messages and quotes, LLM cannot invent a source", () => {
  const rows = [
    [11, "A", [0, 1]],
    [12, "B", [1, 0]],
    [13, "B", [0.9, 0.43]],
    [12, "C", [0.8, 0.6]],
  ].map(([id, quote, v]) => ({
    id,
    quote,
    vector: new Uint8Array(new Float32Array(v).buffer),
  }));
  const hits = nearest(rows, [1, 0]);
  assert.deepEqual(
    hits.map((h) => h.id),
    [12],
  );
  assert.equal(
    grounded({ kind: "full", answer: "x", ids: [99] }, hits).kind,
    "none",
  );
  assert.equal(
    grounded({ kind: "partial", answer: "x", ids: [12] }, hits).sources[0]
      .quote,
    "B",
  );
});
test("bad import fails in background, isolates users and persists interruption status", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rag-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "test.upload");
  const stages = [];
  let finish;
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  const q = new RagQueue(dir, (_, event) => {
    stages.push(event.stage);
    if (event.stage === "failed") finish();
  });
  writeFileSync(file, "{");
  const job = q.enqueue("one", file);
  assert.equal(job.stage, "queued");
  assert.throws(() => q.enqueue("one", file), /очередь/);
  assert.equal(q.status("two").stage, "idle");
  await done;
  assert.deepEqual(stages, ["queued", "cleaning", "failed"]);
  assert.match(q.status("one").error, /JSON/);
  q.update("two", {
    id: "interrupted",
    stage: "embedding",
    processed: 7,
    total: 9,
  });
  q.jobs.close();
  const next = new RagQueue(dir, () => {});
  assert.equal(next.status("two").stage, "failed");
  assert.equal(next.status("two").processed, 7);
  next.jobs.close();
});

test("Price requests prioritize sellers and collapse duplicate quotes", () => {
  const rows = [
    "Кто продаёт лампу?",
    "Продам лампу за 350 рублей",
    "Продам лампу за 350 рублей!",
  ].map((quote, id) => ({
    id,
    quote,
    date: "2026-01-01",
    vector: new Uint8Array(new Float32Array([1, 0]).buffer),
  }));
  const hits = nearest(rows, [1, 0], "Сколько стоит лампа?");
  assert.deepEqual(
    hits.map((h) => h.id),
    [1, 0],
  );
});
test("Verified answers preserve price units, reject invented figures and mark missing details", () => {
  const hits = [{ id: 77, quote: "Продам стол цвета венге за 8тр" }];
  const output = {
    answer: "Стол цвета венге стоит 8000 рублей",
    missing: "",
    ids: [77],
  };
  const check = (answer) =>
    verifiedAnswer("Сколько стоит стол?", { ...output, answer }, hits);
  assert.equal(check(output.answer).answer, output.answer);
  assert.doesNotMatch(check("Стоимость 77 рублей").answer, /77 рублей/);
  assert.match(check("Цена 9999 рублей").answer, /венге за 8тр/);
  assert.equal(
    verifiedAnswer("Цена и пробег?", { ...output, answer: "Цена 50 тысяч" }, [
      { id: 77, quote: "Авто за 50 тысяч" },
    ]).kind,
    "partial",
  );
  assert.equal(
    verifiedAnswer("Цена?", { ...output, ids: [77, 19] }, hits).kind,
    "none",
  );
});
test(
  "Retry resumes per owner and keeps the previous index readable on failure",
  { timeout: 20000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "final-rag-"));
    const before = process.env.OLLAMA_URL;
    let batches = [],
      fail = false,
      finish;
    const server = createServer(async (req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) raw += part;
      const data = JSON.parse(raw);
      if (data.input) {
        batches.push(data.input.length);
        if (fail && data.input.length === 1) res.statusCode = 503;
        return res.end(
          JSON.stringify({ embeddings: data.input.map(() => [1, 0]) }),
        );
      }
      const records = JSON.parse(data.messages[1].content).announcements;
      res.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              answer: "Белый стол",
              missing: "",
              ids: [records[0].id],
            }),
          },
        }),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    process.env.OLLAMA_URL = "http://127.0.0.1:" + server.address().port;
    const q = new RagQueue(dir, (_, job) => {
      if (["failed", "done"].includes(job.stage)) finish(job);
    });
    t.after(() => {
      q.jobs.close();
      server.close();
      if (before === undefined) delete process.env.OLLAMA_URL;
      else process.env.OLLAMA_URL = before;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    let i = 0;
    function index(owner, messages) {
      return new Promise((resolve) => {
        finish = resolve;
        const file = join(dir, ++i + ".upload");
        writeFileSync(file, JSON.stringify({ messages }));
        q.enqueue(owner, file);
      });
    }
    assert.equal((await index("a", [msg])).stage, "done");
    const data = Array.from({ length: 17 }, (_, i) => ({
      ...msg,
      id: 100 + i,
      text: "Лот " + i,
    }));
    fail = true;
    const failed = await index("a", data);
    assert.equal(failed.stage, "failed");
    assert.equal(failed.processed, 16);
    assert.equal(failed.index.messages, 1);
    assert.equal((await q.ask("a", "Цвет ID 31?")).sources[0].id, 31);
    await assert.rejects(q.ask("b", "Стол?"), /загрузите/);
    fail = false;
    batches = [];
    assert.equal((await index("a", data)).stage, "done");
    assert.deepEqual(batches, [1]);
    batches = [];
    await index("b", data);
    assert.deepEqual(batches, [16, 1]);
    const thread = [
      { ...msg, id: 50, from_id: "seller", text: "Продам холодильник" },
      { ...msg, id: 51, from_id: "buyer", text: "За 1000?", reply_to_message_id: 50 },
      { ...msg, id: 52, from_id: "seller", text: "4500", reply_to_message_id: 51 },
    ];
    assert.equal((await index("a", thread)).stage, "done");
    for (const args of [["Цена?"], ["Цена ID 50?"], ["Цена?", 52]]) {
      const turn = await q.ask("a", ...args);
      assert.deepEqual(turn.sources.map(s => s.id), [50, 52]);
      assert.match(turn.answer, /4500/);
      assert.doesNotMatch(turn.answer, /1000/);
    }
  },
);

test("Отделяет недостающие сведения от подтверждённой цены", () => {
  const turn = verifiedAnswer(
    "Сколько стоит чайник и какая у него марка?",
    { ids: [41077], answer: "Чайник стоит 249 рублей. Марка не указана.", missing: "" },
    [{ id: 41077, quote: "продам чайник 249 (рублей)" }],
  );
  assert.equal(turn.kind, "partial");
  assert.equal(turn.answer, "Чайник стоит 249 рублей.");
  assert.equal(turn.missing, "Марка не указана.");
});
