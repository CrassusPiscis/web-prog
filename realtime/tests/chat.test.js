import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Room, archive, saveTurn } from "../src/rag/chat.js";

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "room-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("Shared posts survive restarts, don't reveal account keys, and respect limits", (t) => {
  const dir = folder(t);
  const a = { owner: "private-hash", username: "A" };
  let room = new Room(dir);
  assert.throws(() => room.post(a, "  "), { status: 400 });
  assert.throws(() => room.post(a, "x".repeat(601)), { status: 400 });
  const first = room.post(a, " Вопрос ");
  room.close();
  room = new Room(dir);
  try {
    assert.equal(room.recent(a.owner)[0].mine, 1);
    assert.deepEqual({ ...room.recent("B")[0] }, { ...first, mine: 0 });
    assert.equal(first.text, "Вопрос");
    for (let i = 0; i < 7; i++) room.post(a, "Ещё");
    assert.throws(() => room.post(a, "Ещё"), { status: 429 });
    for (let i = 0; i < 100; i++)
      room.post({ owner: "k" + i, username: "u" + i }, "msg" + i);
    assert.equal(room.recent("B").length, 100);
    assert.equal(room.recent("B")[0].text, "msg0");
  } finally {
    room.close();
  }
});

test("Archive pagination, old indices and per-account assistant conversations", (t) => {
  const dir = folder(t);
  const [a, b] = ["a", "b"].map((key) => {
    const file = join(dir, key + ".sqlite");
    const db = new DatabaseSync(file);
    db.exec(
      "CREATE TABLE messages(id INTEGER PRIMARY KEY,author TEXT,date TEXT,raw TEXT)",
    );
    for (let i = 1; i <= 35; i++)
      db.prepare("INSERT INTO messages VALUES(?,?,?,?)").run(
        i,
        key,
        "2025-01-01",
        "Объявление",
      );
    db.close();
    return file;
  });
  assert.deepEqual(archive(a).turns, []);
  const db = new DatabaseSync(a);
  for (let i = 0; i < 41; i++) saveTurn(db, { question: "my" + i });
  db.close();
  const page = archive(a);
  assert.equal(page.turns.length, 40);
  assert.equal(page.turns[0].question, "my1");
  assert.deepEqual(archive(b).turns, []);
  assert.equal(page.items.length, 30);
  assert.equal(page.more, true);
  const older = archive(a, page.items[0].id);
  assert.equal(older.items.length, 5);
  assert.equal(older.more, false);
  assert.equal(older.items.at(-1).id, 5);
});
