import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { createRag } from "../src/rag/service.js";
import { prepare } from "../src/rag/telegram.js";

const one = {
  type: "message",
  id: 41077,
  from: "Тест",
  date: "2026-11-07T12:19:01",
  text: ["продам ", { text: "чайник" }, " 249 (рублей)"],
};
test("Telegram: rich text, exclusions, overlap and provenance", () => {
  const { chunks, messages } = prepare({
    messages: [
      one,
      one,
      { ...one, id: 3, type: "service" },
      { ...one, id: 5, text: "🔥" },
      { ...one, id: 7, text: "я".repeat(1000) },
    ],
  });
  assert.equal(messages.length, 2);
  assert.equal(chunks[0].quote, "продам чайник 249 (рублей)");
  assert.deepEqual(
    chunks.slice(1).map((c) => [c.id, c.quote.length]),
    [
      [7, 700],
      [7, 380],
    ],
  );
});

test(
  "HTTP → FIFO → worker → SQLite → WS, partial answer, rollback and invalid citation",
  { timeout: 25000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "lab7-"));
    let batches = [];
    let fail = false,
      invalid = false;
    const mock = createServer(async (req, res) => {
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) body += part;
      if (req.url === "/api/users/me")
        return res.end(
          JSON.stringify({
            role:
              req.headers.authorization === "Bearer admin" ? "ADMIN" : "USER",
          }),
        );
      if (req.url === "/api/embed") {
        const size = JSON.parse(body).input.length;
        batches.push(size);
        if (fail && size === 1) res.statusCode = 503;
        return res.end(
          JSON.stringify({
            embeddings: JSON.parse(body).input.map((s) =>
              s.includes("космос") ? [0, 1] : [1, 0],
            ),
          }),
        );
      }
      const context = JSON.parse(JSON.parse(body).messages[1].content);
      const ids = invalid ? [123] : context.announcements.map((c) => c.id);
      res.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              answer: "249 рублей",
              missing: "Марка",
              ids,
            }),
          },
        }),
      );
    });
    mock.listen(0, "127.0.0.1");
    await once(mock, "listening");
    process.env.OLLAMA_URL = process.env.BACKEND_URL =
      "http://127.0.0.1:" + mock.address().port;
    const origin = "http://localhost:8080";
    const rag = createRag(directory, origin);
    const server = createServer(async (req, res) => {
      const respond = (code, data) => {
        res.writeHead(code);
        res.end(JSON.stringify(data));
      };
      try {
        await rag.handle(req, respond, async (r) =>
          JSON.parse((await once(r, "data"))[0]),
        );
      } catch (e) {
        respond(e.status || 500, { error: e.message });
      }
    });
    server.on("upgrade", rag.upgrade);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "127.0.0.1:" + server.address().port + "/realtime/rag/";
    const headers = { origin, cookie: "dormitory_access=admin" };
    const ws = new WebSocket("ws://" + base + "events", { headers });
    t.after(async () => {
      ws.terminate();
      rag.close();
      server.close();
      mock.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    });
    const events = [];
    ws.on("message", (data) => events.push(JSON.parse(data).job));
    await once(ws, "open");
    const post = (path, data, h = headers) =>
      fetch("http://" + base + path, {
        method: "POST",
        headers: h,
        body: JSON.stringify(data),
      });
    const upload = () => post("index", { messages: [one] });
    const ask = async (question = "Цена и марка чайника?") =>
      (await post("ask", { question })).json();
    assert.equal(
      (await post("index", {}, { origin, cookie: "dormitory_access=user" }))
        .status,
      403,
    );
    const wait = async (id, stage) => {
      while (!events.some((e) => e?.id === id && e.stage === stage))
        await once(ws, "message");
    };
    const response = await upload();
    assert.equal(response.status, 202);
    const { id } = await response.json();
    const second = await (await upload()).json();
    await wait(second.id, "done");
    assert.equal(
      events.find((e) => e?.id === id && e.stage === "done").processed,
      1,
    );
    fail = true;
    const data = {
      messages: Array.from({ length: 17 }, (_, id) => ({
        ...one,
        id: id + 1,
        text: "Лот " + id,
      })),
    };
    const retry = async () => (await (await post("index", data)).json()).id;
    await wait(await retry(), "failed");
    fail = false;
    const result = await ask();
    assert.equal(result.missing, "Марка");
    assert.deepEqual(result.sources, [
      {
        id: one.id,
        quote: "продам чайник 249 (рублей)",
        author: one.from,
        date: one.date,
      },
    ]);
    assert.deepEqual((await ask("космос")).sources, []);
    invalid = true;
    assert.deepEqual((await ask()).sources, []);
    batches = [];
    await wait(await retry(), "done");
    assert.deepEqual(batches, [1]);
  },
);
