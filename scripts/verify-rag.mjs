// Pass a Telegram export to replace the test account's index. No student data is modified.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE
    ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
    : "playwright"
);
const env = Object.fromEntries(
  (await readFile(new URL("../.env", import.meta.url), "utf8"))
    .split(/\r?\n/)
    .filter((s) => s && !s.startsWith("#") && s.includes("="))
    .map((s) => [s.slice(0, s.indexOf("=")), s.slice(s.indexOf("=") + 1)]),
);
const base = process.env.GAME_URL || "http://localhost:8080";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--no-proxy-server", "--host-resolver-rules=MAP localhost 127.0.0.1"],
});
try {
  const ctx = await browser.newContext({
    viewport: { width: 1366, height: 840 },
  });
  const api = base + "/realtime/rag/";
  const headers = { Origin: base };
  const page = await ctx.newPage();
  const errors = [],
    events = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("websocket", (ws) => {
    if (ws.url().endsWith("/rag/events"))
      ws.on("framereceived", (frame) => events.push(JSON.parse(frame.payload)));
  });
  await page.goto(base + "/rag");
  assert.ok(page.url().includes("/login?next="));
  assert.equal(
    (await ctx.request.post(api + "status", { headers })).status(),
    401,
  );
  const login = await ctx.request.post(base + "/api/auth/login", {
    headers,
    data: {
      username: env.BOOTSTRAP_ADMIN_USERNAME || "admin",
      password: env.BOOTSTRAP_ADMIN_PASSWORD,
    },
  });
  assert.equal(login.status(), 200);
  assert.equal(
    (
      await ctx.request.post(api + "status", {
        headers: { Origin: "https://other.invalid" },
      })
    ).status(),
    403,
  );
  await page.goto(base + "/rag");
  await page.getByText("В сети", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Общий чат/ }).click();
  await page.getByLabel("Сообщение для всех").fill("черновик");
  await page.keyboard.press("Shift+Enter");
  await page.getByRole("button", { name: /Помощник По архиву/ }).click();
  assert.equal(await page.locator("#question").inputValue(), "");
  console.log("PASS protected route, origin and WebSocket");
  if (process.argv[2]) {
    const oldId = events.findLast((e) => e.stage)?.id;
    if (await page.getByText("Управление архивом").count())
      await page.getByText("Управление архивом").click();
    await page
      .locator("input[type=file]")
      .setInputFiles(resolve(process.argv[2]));
    const response = page.waitForResponse((r) => r.url() === api + "index");
    await page
      .getByRole("button", { name: /Создать индекс|Обновить индекс/ })
      .click();
    const accepted = await response;
    assert.equal(accepted.status(), 202);
    await page.waitForFunction((old) => {
      const el = document.querySelector("[data-stage]");
      return (
        el?.textContent.includes("Задача") &&
        (!old || !el.textContent.includes(old))
      );
    }, oldId);
    const job = events.findLast((event) => event.stage === "queued");
    assert.ok(job, "Queued job received through WebSocket");
    assert.ok(job.id);
    console.log("Job", job.id);
    await page.waitForFunction(
      (id) => {
        const el = document.querySelector("[data-stage]");
        return (
          el?.textContent.includes(id) &&
          ["done", "failed"].includes(el.dataset.stage)
        );
      },
      job.id,
      { timeout: 600000 },
    );
    const steps = events.filter((e) => e.id === job.id);
    console.log(
      steps.map((s) => s.stage + " " + s.processed).join(", "),
      steps.at(-1)?.error || steps.at(-1)?.index,
    );
    assert.equal(steps.at(-1)?.stage, "done");
    assert.ok(steps.some((e) => e.stage === "embedding" && e.processed > 0));
  }
  await page.reload();
  await page.locator('[data-stage="done"]').waitFor();
  await page.getByText("Спросить об этом").last().waitFor();
  const sample = await (
    await ctx.request.post(api + "sample", { headers })
  ).json();
  assert.equal(sample.username, "baraholka_vyazma_67");
  assert.ok(sample.messages.length);
  const oldCount = await page.getByTestId("rag-answer").count();
  await page.getByText("Спросить об этом").last().click();
  await page.getByLabel("Отменить выбор").click();
  console.log("PASS sample, archive and mode switch");
  for (const q of [
    "Сколько стоит журнальный столик и какого он цвета?",
    "Какой пробег и цена у ВАЗ 2114 2009 года?",
    "Продаётся ли телескоп Celestron NexStar 8SE?",
  ]) {
    await page.locator("#question").fill(q);
    const ready = page.waitForResponse((r) => r.url() === api + "ask", {
      timeout: 340000,
    });
    await page.locator("#question").press("Enter");
    const response = await ready;
    const data = await response.json();
    console.log(
      q,
      data.kind,
      data.answer || data.error,
      data.sources?.map((s) => s.id),
    );
    assert.equal(response.status(), 200);
    await page.waitForFunction(
      (text) =>
        [...document.querySelectorAll('[data-testid="rag-answer"]')].at(-1)
          ?.textContent === text,
      data.answer,
    );
    assert.equal(
      await page.locator("article").last().locator("blockquote").count(),
      data.sources.length,
    );
    for (const s of data.sources)
      assert.ok(s.author && s.date && s.id && s.quote);
    if (q.includes("столик")) {
      assert.ok(data.sources.some((s) => /столик/i.test(s.quote)));
      assert.match(data.answer, /венге/iu);
      await mkdir("output/rag", { recursive: true });
      await page.screenshot({ path: "output/rag/answer.png", fullPage: true });
    }
    if (q.includes("пробег")) assert.equal(data.kind, "partial");
    if (q.includes("телескоп")) assert.equal(data.kind, "none");
  }
  await page.reload();
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll('[data-testid="rag-answer"]').length === count,
    Math.min(40, oldCount + 3),
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "No horizontal overflow " + width,
    );
  }
  assert.deepEqual(errors, []);
  console.log("PASS full, partial, missing, mobile and no browser errors");
} finally {
  await browser.close();
}
