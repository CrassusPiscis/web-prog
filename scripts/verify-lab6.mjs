// Run against Compose. Creates and removes only its own marked student.
import { readFileSync } from "node:fs";
import { randomUUID, randomInt } from "node:crypto";
import assert from "node:assert/strict";
const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [
      l.slice(0, l.indexOf("=")),
      l.slice(l.indexOf("=") + 1).replace(/^['"]|['"]$/g, ""),
    ]),
);
const base = `http://localhost:${env.BACKEND_PORT || 8000}`;
const auth = await fetch(base + "/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    username: env.BOOTSTRAP_ADMIN_USERNAME,
    password: env.BOOTSTRAP_ADMIN_PASSWORD,
  }),
});
assert.equal(auth.status, 200);
const token = (await auth.json()).accessToken;
async function call(path, method = "GET", body) {
  return fetch(base + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function revision() {
  const r = await call("/api/realtime/revision");
  assert.equal(r.status, 200);
  return (await r.json()).revision;
}
let id;
const marker = "LAB6_VERIFY_" + randomUUID();
const isu = randomInt(1000000000, 2000000000);
try {
  const row = {
    fullName: marker,
    group: "P3320",
    isuId: isu,
    dormitory: "Учебная проверка",
    room: 42,
    moveInDate: "2026-11-30",
    foreigner: false,
    notes: marker,
  };
  let rev = await revision();
  const created = await call("/api/requests", "POST", row);
  assert.equal(created.status, 201);
  id = (await created.json()).id;
  assert.ok((await revision()) > rev);
  const stale = await call("/api/realtime/import", "POST", {
    requestId: randomUUID(),
    revision: rev,
    policy: "update",
    rows: [{ ...row, room: 43 }],
  });
  assert.equal(stale.status, 409);
  rev = await revision();
  const rejected = await call("/api/realtime/import", "POST", {
    requestId: randomUUID(),
    revision: rev,
    policy: "reject",
    rows: [row],
  });
  assert.equal(rejected.status, 409);
  assert.equal(await revision(), rev, "rollback must not change revision");
  const requestId = randomUUID();
  const body = {
    requestId,
    revision: rev,
    policy: "update",
    rows: [{ ...row, room: 44 }],
  };
  const imported = await call("/api/realtime/import", "POST", body);
  assert.equal(imported.status, 200);
  const result = await imported.json();
  assert.equal(result.updated, 1);
  const again = await call("/api/realtime/import", "POST", body);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), result);
  assert.equal(
    await revision(),
    result.revision,
    "retry must not create another event",
  );
  const student = await (await call(`/api/requests/${id}`)).json();
  assert.equal(student.room, 44);
  const denied = await fetch(base + "/internal/student-events");
  assert.equal(denied.status, 403);
  console.log(
    "PASS revision, stale-preview 409, reject rollback, atomic import, idempotent retry, service authentication",
  );
} finally {
  if (id) {
    const r = await call(`/api/requests/${id}`);
    if (r.ok) {
      const s = await r.json();
      assert.equal(s.notes, marker);
      assert.equal(s.isuId, isu);
      assert.equal((await call(`/api/requests/${id}`, "DELETE")).status, 204);
    }
  }
}
