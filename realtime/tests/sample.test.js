import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { publicSample, listings, lookup } from "../src/rag/participants.js";
import { prepare } from "../src/rag/prepare.js";

async function tempFile(t) {
  const dir = await mkdtemp(join(tmpdir(), "vyazma-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, "vyazma.json");
}

test("Clean checkout offers a usable public example without contact details", async (t) => {
  const sample = await publicSample(await tempFile(t));
  const { stats, messages } = prepare(sample);
  assert.equal(stats.publicGroup, true);
  assert.equal(stats.messages, 7);
  assert.equal(stats.records, stats.messages);
  for (const m of messages) {
    assert.equal(m.author, "Имя скрыто");
    assert.doesNotMatch(m.raw, /https?:|@|(?:\d[\s().-]*){10}/u);
  }
  const catalog = listings(sample);
  assert.equal(lookup(catalog, "Сколько стоит журнальный столик?")[0].id, 106);
  assert.equal(lookup(catalog, "ВАЗ 2114 2009")[0].id, 110);
});

test("Prefer the local public archive and never silently substitute a wrong or broken file", async (t) => {
  const path = await tempFile(t);
  const data = await publicSample(path);
  const local = { ...data, name: "Local", messages: data.messages.slice(0, 1) };
  await writeFile(path, JSON.stringify(local));
  assert.deepEqual(await publicSample(path), local);
  for (const bad of [
    { ...local, method: "Telegram API" },
    { ...local, username: "private" },
    { ...local, messages: [] },
  ]) {
    await writeFile(path, JSON.stringify(bad));
    await assert.rejects(publicSample(path), /Нет публичной выборки/);
  }
  await writeFile(path, "{");
  await assert.rejects(publicSample(path), SyntaxError);
});
