import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { admin, cookieToken, javaRequest, ServiceError } from "../backend.js";

export function createRag(directory, origin) {
  const file = join(directory, "rag.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,author TEXT,date TEXT,text TEXT);
    CREATE TABLE IF NOT EXISTS chunks(id INTEGER REFERENCES messages(id),quote TEXT,vector BLOB);
    CREATE TABLE IF NOT EXISTS metadata(value TEXT);`);
  const stats = () =>
    JSON.parse(db.prepare("SELECT value FROM metadata").get()?.value || "null");
  const jobs = new Map(),
    queue = [],
    workers = new Set();
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let busy = false,
    queries = 0,
    closed = false;
  function send(client, job) {
    if (client.readyState === 1)
      client.send(JSON.stringify({ job, stats: stats() }));
  }
  function update(job, patch) {
    Object.assign(job, patch);
    for (const client of ws.clients) send(client, job);
  }
  function run(data, progress) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./worker.js", import.meta.url), {
        workerData: { file, ...data },
      });
      workers.add(worker);
      worker.on("message", (m) => {
        if (m.error) reject(new ServiceError(503, m.error));
        else if (m.stage === "done" || m.answer) resolve(m);
        else progress(m);
      });
      worker.on("error", reject);
      worker.on("exit", () => {
        workers.delete(worker);
        reject(new ServiceError(503, "Обработка прервана"));
      });
    });
  }
  async function drain() {
    if (busy || closed) return;
    busy = true;
    while (queue.length && !closed) {
      const { job, source } = queue.shift();
      try {
        update(job, await run({ source }, (m) => update(job, m)));
      } catch (e) {
        update(job, { stage: "failed", error: e.message });
      }
    }
    busy = false;
  }
  async function handle(req, respond, readJson) {
    if (req.method !== "POST" || req.headers.origin !== origin)
      throw new ServiceError(403, "Недопустимый Origin или метод");
    const token = cookieToken(req.headers.cookie);
    if (req.url === "/realtime/rag/index") {
      await admin(token);
      let size = 0;
      const parts = [];
      for await (const part of req) {
        size += part.length;
        if (size > 64 * 1024 * 1024)
          throw new ServiceError(413, "Экспорт больше 64 МиБ");
        parts.push(part);
      }
      if (queue.length >= 2) throw new ServiceError(429, "Очередь заполнена");
      const job = { id: randomUUID(), stage: "queued", processed: 0, total: 0 };
      if (jobs.size >= 24) jobs.delete(jobs.keys().next().value);
      jobs.set(job.id, job);
      queue.push({ job, source: Buffer.concat(parts) });
      respond(202, job);
      update(job, {});
      setImmediate(drain);
      return;
    }
    if (req.url !== "/realtime/rag/ask")
      throw new ServiceError(404, "Маршрут не найден");
    await javaRequest("/api/users/me", token);
    const question = (await readJson(req))?.question;
    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 600
    )
      throw new ServiceError(400, "Введите вопрос до 600 символов");
    if (queries >= 3) throw new ServiceError(429, "Слишком много запросов");
    queries++;
    try {
      respond(200, await run({ question: question.trim() }));
    } finally {
      queries--;
    }
  }
  async function upgrade(req, socket, head) {
    socket.on("error", () => socket.destroy());
    try {
      if (req.url !== "/realtime/rag/events" || req.headers.origin !== origin)
        return socket.destroy();
      await javaRequest("/api/users/me", cookieToken(req.headers.cookie));
      ws.handleUpgrade(req, socket, head, (client) => {
        client.on("error", () => client.terminate());
        send(client, null);
        for (const job of jobs.values()) send(client, job);
      });
    } catch {
      socket.destroy();
    }
  }
  const heartbeat = setInterval(() => {
    for (const client of ws.clients) client.ping();
  }, 25000);
  return {
    handle,
    upgrade,
    close() {
      closed = true;
      clearInterval(heartbeat);
      for (const client of ws.clients) client.terminate();
      ws.close();
      for (const worker of workers) worker.terminate();
      db.close();
    },
  };
}
