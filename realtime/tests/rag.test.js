import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepare, splitText } from "../src/rag/prepare.js";
import { grounded, nearest } from "../src/rag/models.js";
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
