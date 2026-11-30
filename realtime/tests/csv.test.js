import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
async function parse(text) {
  const dir = await mkdtemp(join(tmpdir(), "dorm-csv-"));
  try {
    const path = join(dir, "in.csv");
    await writeFile(path, text);
    return await new Promise((resolve, reject) => {
      const w = new Worker(new URL("../src/csv-worker.js", import.meta.url), {
        workerData: { path },
      });
      w.once("message", resolve);
      w.once("error", reject);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const header =
  "fullName,group,isuId,dormitory,room,moveInDate,foreigner,notes\n";
test("BOM, embedded quote/comma and multiline CSV remain one record", async () => {
  const r = await parse(
    "\uFEFF" +
      header +
      '"Иван ""Иваныч""",P3320,123,Общага,3,2026-09-01,false,"a,b\nc"\n',
  );
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].notes, "a,b\nc");
  assert.equal(r.rows[0].fullName, 'Иван "Иваныч"');
});
test("invalid dates, duplicate IDs and integer validation yield row errors", async () => {
  const r = await parse(
    header +
      "Иван,P3320,123,Общага,3,2026-09-01,false,\nИван,P3320,123,Общага,3,2026-09-01,false,\nИван,P3320,124,Общага,0,2026-02-30,true,\n",
  );
  assert.equal(r.rows.length, 1);
  assert.equal(r.errors.length, 2);
});
test("unknown columns and broken quote are rejected", async () => {
  assert.ok((await parse("foo,bar\na,b")).error);
  assert.ok((await parse(header + '"bad')).error);
});
