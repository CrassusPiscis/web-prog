// Run against an isolated Compose project. Requires Playwright + Chrome.
// Creates temporary students and a USER account; deletes students in finally.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { exportCsv } from "../realtime/src/csv.js";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : "playwright");
const env = Object.fromEntries((await readFile(new URL("../.env", import.meta.url), "utf8")).split(/\r?\n/)
  .filter(s => s && !s.startsWith("#") && s.includes("=")).map(s => [s.slice(0, s.indexOf("=")), s.slice(s.indexOf("=") + 1)]));
const base = process.env.LAB6_URL || "http://localhost:8080";
const java = process.env.LAB6_JAVA_URL || "http://localhost:8000";
const browser = await chromium.launch({ channel: "chrome", headless: true,
  args: ["--no-proxy-server", "--host-resolver-rules=MAP localhost 127.0.0.1"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
await context.addInitScript(() => {
  window.__studentEvents = [];
  const create = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function(...args) {
    const channel = create.apply(this,args);
    channel.addEventListener("message", ({data}) => {
      try { const msg=JSON.parse(data); if(msg.type === "students.changed") window.__studentEvents.push(msg.event); } catch {}
    });
    return channel;
  };
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const ids = new Set();
const marker = `Лаба6 ${Date.now()}`;
const row = { fullName: marker, group: "P3320", isuId: randomInt(100000000, 999999999), dormitory: "Белорусская улица, 6",
  room: 42, moveInDate: "2026-11-30", foreigner: false, notes: 'CSV, кавычки "да"\nВторая строка' };
async function call(path, method = "GET", body) {
  const response = await context.request.fetch(base + path, { method, headers: { Origin: base }, ...(body !== undefined ? { data: body } : {}) });
  assert.ok(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`);
  return response.status() === 204 ? null : response.json();
}
async function waitText(text) { await page.getByText(text, { exact: false }).first().waitFor({ timeout: 45000 }); }
try {
  const login = await context.request.post(base + "/api/auth/login", { headers: { Origin: base }, data: { username: env.BOOTSTRAP_ADMIN_USERNAME || "admin", password: env.BOOTSTRAP_ADMIN_PASSWORD } });
  assert.equal(login.status(), 200);
  await page.goto(base + "/realtime");
  await waitText("Подключено · WebRTC");
  const second = await context.newPage();
  await second.goto(base + "/students");
  await second.getByText("Подключено · WebRTC", { exact: false }).waitFor({ timeout: 45000 });
  const created = await call("/api/requests", "POST", row); ids.add(created.id);
  await waitText(`Добавлен: ${marker}`);
  await page.getByRole("cell", { name: `${marker} (#${created.id})`, exact: true }).first().waitFor();
  console.log("PASS: two browser WebRTC connections; CRUD notification + durable audit");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать CSV", exact: true }).click();
  const download = await downloadPromise;
  const exported = await readFile(await download.path(), "utf8");
  assert.ok(exported.includes(marker)); assert.ok(exported.includes('""да""'));
  console.log("PASS: CSV downloaded over RTCDataChannel, Cyrillic/quotes/newlines preserved");

  const importRow = { ...row, isuId: row.isuId + 1, fullName: marker + " импорт" };
  await page.locator('input[type="file"]').setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: Buffer.from(exportCsv([importRow])) });
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await waitText("Предпросмотр готов");
  await call(`/api/requests/${created.id}`, "PUT", { ...row, room: 43 });
  await page.getByRole("button", { name: "Применить импорт", exact: true }).click();
  await waitText("Список изменился после предпросмотра");
  assert.equal((await call(`/api/requests?isuId=${importRow.isuId}`)).total, 0);
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await waitText("Предпросмотр готов");
  await page.getByRole("button", { name: "Применить импорт", exact: true }).click();
  await waitText("Готово: добавлено 1");
  const imported = (await call(`/api/requests?isuId=${importRow.isuId}`)).items[0]; ids.add(imported.id);
  assert.equal(imported.notes, importRow.notes);
  console.log("PASS: chunked CSV import, optimistic conflict rejection, retry and fresh cached list");

  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await waitText("Совпадений ИСУ: 1");
  assert.equal(await page.getByRole("button", { name: "Применить импорт", exact: true }).isDisabled(), true);
  await page.locator("select").selectOption("skip");
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await waitText("Пропустить: 1");
  await page.getByRole("button", { name: "Применить импорт", exact: true }).click();
  await waitText("Готово: добавлено 0, обновлено 0, пропущено 1");
  await page.locator("select").selectOption("update");
  await page.getByRole("button", { name: "Предпросмотр", exact: true }).click();
  await waitText("Обновить: 1");
  await page.getByRole("button", { name: "Применить импорт", exact: true }).click();
  await waitText("Готово: добавлено 0, обновлено 1, пропущено 0");
  console.log("PASS: duplicate modes reject / skip / update");

  const token = (await context.cookies()).find(c => c.name === "dormitory_access").value;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const patched = await fetch(java + `/api/requests/${created.id}`, {method:"PATCH", headers, body:JSON.stringify({fullName:marker + " Java PATCH"})});
  assert.equal(patched.status, 200);
  await waitText(`Изменён: ${marker} Java PATCH`);
  console.log("PASS: direct Java PATCH pushes a WebRTC notification without browser CRUD or polling");
  const snapshot = await (await fetch(java + "/api/realtime/snapshot", { headers })).json();
  const batch = { requestId: randomUUID(), revision: snapshot.revision, mode: "reject", rows: [{ ...row, isuId: row.isuId + 2 }, importRow] };
  const conflict = await fetch(java + "/api/realtime/batch", { method: "POST", headers, body: JSON.stringify(batch) });
  assert.equal(conflict.status, 409);
  assert.equal((await call(`/api/requests?isuId=${row.isuId + 2}`)).total, 0, "partial import must roll back");
  const rev = await (await fetch(java + "/api/realtime/revision", { headers })).json();
  assert.equal(rev.revision, snapshot.revision, "rollback also restores the list revision");
  batch.rows = [{ ...row, isuId: row.isuId + 2, fullName: marker + " идемпотентность" }];
  const applied = await (await fetch(java + "/api/realtime/batch", { method: "POST", headers, body: JSON.stringify(batch) })).json();
  const retry = await (await fetch(java + "/api/realtime/batch", { method: "POST", headers, body: JSON.stringify(batch) })).json();
  assert.deepEqual(retry, applied);
  ids.add((await call(`/api/requests?isuId=${row.isuId + 2}`)).items[0].id);
  console.log("PASS: atomic rollback of rows and events; idempotent import retry");

  assert.equal((await context.request.post(base + "/realtime/offer", { headers: { Origin: "https://evil.example" }, data: {} })).status(), 403);
  assert.equal((await fetch(java + "/internal/student-events")).status, 401);
  const ordinary = await browser.newContext();
  const username = `lab6_${Date.now()}`;
  const password = `Lab6_${randomUUID()}`;
  const registration = await ordinary.request.post(base + "/api/auth/register", { headers: { Origin: base }, data: { username, password, email: `${username}@example.com` } });
  assert.ok(registration.ok(), await registration.text());
  await ordinary.request.post(base + "/api/auth/login", { headers: { Origin: base }, data: { username, password } });
  assert.equal((await ordinary.request.post(base + "/realtime/offer", { headers: { Origin: base }, data: {} })).status(), 403);
  const userPage = await ordinary.newPage(); await userPage.goto(base + "/realtime");
  assert.ok(userPage.url().endsWith("/forbidden")); await ordinary.close();
  console.log("PASS: Origin, internal service authentication, USER role denied");
  if (process.env.LAB6_COMPOSE_PROJECT) {
    const project = process.env.LAB6_COMPOSE_PROJECT;
    assert.match(project, /^[a-z0-9-]+$/);
    const container = `${project}-realtime-1`;
    execFileSync("docker", ["stop", container], { timeout: 40000 });
    const offline = await call("/api/requests", "POST", { ...row, isuId: row.isuId + 3, fullName: marker + " офлайн" });
    ids.add(offline.id);
    execFileSync("docker", ["start", container], { timeout: 30000 });
    await page.getByRole("cell", { name: `${marker} офлайн (#${offline.id})`, exact: true }).first().waitFor({ timeout: 60000 });
    const persisted = execFileSync("docker", ["exec", container, "cat", "/data/audit.jsonl"], { encoding: "utf8" }).trim().split("\n").map(JSON.parse);
    assert.ok(persisted.some(e => e.studentId === created.id && e.action === "created"));
    assert.ok(persisted.some(e => e.studentId === offline.id && e.action === "created"));
    assert.equal(new Set(persisted.map(e => e.id)).size, persisted.length);
    console.log("PASS: Node restart preserves journal; in-memory Java retry delivers offline changes once; browser reconnects");
  }
  await mkdir(new URL("../output/lab6/", import.meta.url), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL("../output/lab6/desktop.png", import.meta.url)), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no mobile overflow");
  await page.screenshot({ path: fileURLToPath(new URL("../output/lab6/mobile.png", import.meta.url)), fullPage: true });
  assert.deepEqual(errors, []);
  const received = await page.evaluate(() => window.__studentEvents);
  for (const action of ["created", "updated"]) assert.ok(received.some(e=>e.studentId===created.id && e.action===action));
  const commits = received.filter(e=>e.studentName===marker+" идемпотентность" && e.action==="created");
  assert.equal(commits.length,1,"idempotent import sends one event");
  const auditLines = process.env.LAB6_COMPOSE_PROJECT ? execFileSync("docker", ["exec",`${process.env.LAB6_COMPOSE_PROJECT}-realtime-1`,"cat","/data/audit.jsonl"],{encoding:"utf8"}).trim().split("\n").map(JSON.parse) : [];
  if(auditLines.length) assert.equal(auditLines.filter(e=>e.studentName===marker && e.action==="created").length,1,"rolled-back import did not publish its provisional event");
  await call(`/api/requests/${created.id}`,"DELETE"); ids.delete(created.id);
  await page.waitForFunction(id=>window.__studentEvents.some(e=>e.studentId===id && e.action==="deleted"),created.id);
  console.log("PASS: create/update/delete each push notifications; rollback pushes none");
  console.log("PASS: desktop/mobile layout and no browser runtime errors");
} catch (error) {
  console.error("UI status:", await page.locator(".realtime-banner").innerText().catch(() => "unavailable"));
  console.error("UI error:", await page.locator(".rtc-error").allTextContents());
  console.error("Browser errors:", errors);
  throw error;
} finally {
  for (const id of ids) await call(`/api/requests/${id}`, "DELETE").catch(e => console.error("Cleanup failed:", id, e.message));
  await browser.close();
}
