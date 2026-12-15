import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit.js";
test("Node assigns audit IDs; duplicates and out-of-order Java revisions survive restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lab6-audit-"));
  let log = new AuditLog(directory);
  try {
    await log.init();
    const [first, second] = await Promise.all([
      log.append({ eventId: "first", revision: 20, action: "created" }),
      log.append({ eventId: "second", revision: 18, action: "updated" })
    ]);
    assert.equal(first.event.id, 1); assert.equal(second.event.id, 2);
    assert.equal((await log.append({ eventId: "first", revision: 20 })).inserted, false);
    await log.close();
    await appendFile(join(directory, "audit.jsonl"), '{"id":3');
    log = new AuditLog(directory); await log.init();
    assert.equal(log.cursor, 2);
    assert.equal((await log.append({ eventId: "second", revision: 18 })).inserted, false);
    await log.append({ eventId: "third", revision: 22, action: "deleted" });
    assert.deepEqual(log.page().events.map(e => e.id), [3, 2, 1]);
    assert.deepEqual(log.page(3).events.map(e => e.id), [2, 1]);
  } finally { await log.close(); await rm(directory, { recursive: true, force: true }); }
});
test("existing legacy journal is preserved when switching away from outbox", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lab6-legacy-"));
  const log = new AuditLog(directory);
  try {
    await appendFile(join(directory, "audit.jsonl"), JSON.stringify({id: 42, action: "created"}) + "\n");
    await log.init();
    const result = await log.append({eventId: "new-event", revision: 1, action: "updated"});
    assert.equal(result.event.id, 43);
    assert.equal(log.events[0].id, 42);
  } finally { await log.close(); await rm(directory, { recursive: true, force: true }); }
});
