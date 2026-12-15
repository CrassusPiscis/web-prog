import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { AuditLog } from "../src/audit.js";
import { authorizeService, StudentEventService } from "../src/studentEvents.js";
const event = action => ({eventId: randomUUID(), revision: 7, action, studentId: 1,
  studentName: "Иван", actor: "admin", createdAt: new Date().toISOString()});
test("service endpoint rejects browser credentials and missing/wrong service token", () => {
  for (const token of [undefined, "", "bad", "Bearer jwt"]) assert.throws(() => authorizeService(token, "secret"), e => e.status === 401);
  authorizeService("secret", "secret");
});
test("every accepted event is persisted before notification; retries do not duplicate either", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lab6-event-"));
  const audit = new AuditLog(directory); await audit.init();
  const received = [];
  const service = new StudentEventService(audit, async e => { assert.ok(audit.events.includes(e)); received.push(e); });
  try {
    const a = event("created"), b = event("updated"), c = event("deleted");
    await Promise.all([service.receive(a), service.receive(b), service.receive(a), service.receive(c)]);
    assert.equal(audit.events.length, 3);
    assert.deepEqual(received.map(e => e.action), ["created", "updated", "deleted"]);
    assert.equal((await service.receive(a)).duplicate, true);
    for (const bad of [null, {}, {...a, action:"forged"}, {...a, studentId:-1}, {...a, actor:""}])
      await assert.rejects(service.receive(bad), e => e.status === 400);
    assert.equal(audit.events.length, 3);
  } finally { await audit.close(); await rm(directory, { recursive:true, force:true }); }
});
