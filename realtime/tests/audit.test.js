import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit.js";
test("durable audit, ordered deduplication, partial crash record recovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lab6-audit-"));
  let log = new AuditLog(directory);
  try {
    await log.init();
    await Promise.all([log.append({ id: 1, action: "created" }), log.append({ id: 2, action: "updated" })]);
    assert.equal(await log.append({ id: 2 }), false);
    await assert.rejects(log.append({ id: 4 }), /Пропуск/);
    await log.close();
    await appendFile(join(directory, "audit.jsonl"), '{"id":3');
    log = new AuditLog(directory); await log.init();
    assert.equal(log.cursor, 2);
    await log.append({ id: 3, action: "deleted" });
    assert.deepEqual(log.page().events.map(e => e.id), [3, 2, 1]);
    assert.deepEqual(log.page(3).events.map(e => e.id), [2, 1]);
  } finally { await log.close(); await rm(directory, { recursive: true, force: true }); }
});
