import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ServiceError } from "../backend.js";

export class RagQueue {
  constructor(dir, notify) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.notify = notify;
    this.queue = [];
    this.busy = false;
    this.queries = new Set();
    this.jobs = new DatabaseSync(join(dir, "tasks.sqlite"));
    this.jobs.exec(
      "CREATE TABLE IF NOT EXISTS jobs(owner TEXT PRIMARY KEY, payload TEXT)",
    );
    for (const row of this.jobs.prepare("SELECT * FROM jobs").all()) {
      const job = JSON.parse(row.payload);
      if (!["done", "failed"].includes(job.stage)) {
        const index = this.summary(row.owner);
        this.update(
          row.owner,
          index?.id === job.id
            ? { ...job, stage: "done", index }
            : {
                ...job,
                stage: "failed",
                error:
                  "Индексация прервана перезапуском. Загрузите файл повторно.",
              },
        );
      }
    }
    for (const name of readdirSync(dir))
      if (/^[a-f0-9-]{36}\.upload$/.test(name))
        rmSync(join(dir, name), { force: true });
  }
  path(owner) {
    return join(this.dir, owner + ".sqlite");
  }
  summary(owner) {
    const db = new DatabaseSync(this.path(owner));
    try {
      db.exec(
        "PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,author TEXT,date TEXT,raw TEXT); CREATE TABLE IF NOT EXISTS chunks(id INTEGER REFERENCES messages(id),quote TEXT,vector BLOB); CREATE TABLE IF NOT EXISTS summary(meta TEXT)",
      );
      return JSON.parse(
        db.prepare("SELECT meta FROM summary").get()?.meta || "null",
      );
    } finally {
      db.close();
    }
  }
  status(owner) {
    const row = this.jobs
      .prepare("SELECT payload FROM jobs WHERE owner=?")
      .get(owner);
    return row ? JSON.parse(row.payload) : { stage: "idle", index: null };
  }
  update(owner, job) {
    this.jobs
      .prepare("INSERT OR REPLACE INTO jobs VALUES (?,?)")
      .run(owner, JSON.stringify(job));
    this.notify(owner, job);
  }
  enqueue(owner, file) {
    if (
      this.queue.length >= 8 ||
      this.queries.has(owner) ||
      !["idle", "failed", "done"].includes(this.status(owner).stage)
    )
      throw new ServiceError(409, "Индексация уже идёт или очередь заполнена.");
    const job = {
      id: randomUUID(),
      stage: "queued",
      processed: 0,
      total: 0,
      index: this.summary(owner),
    };
    this.update(owner, job);
    this.queue.push({ owner, file, job });
    setImmediate(() => this.drain());
    return job;
  }
  async drain() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const { owner, file, job } = this.queue.shift();
      const progress = (change) => {
        Object.assign(job, change);
        this.update(owner, job);
      };
      try {
        progress({ stage: "cleaning" });
        const index = await run(
          { path: this.path(owner), file, id: job.id },
          progress,
        );
        progress({ stage: "done", index });
      } catch (error) {
        progress({ stage: "failed", error: error.message });
      } finally {
        rmSync(file, { force: true });
      }
    }
    this.busy = false;
  }
  async ask(owner, question, reply) {
    if (!["idle", "done", "failed"].includes(this.status(owner).stage))
      throw new ServiceError(409, "Дождитесь завершения индексации.");
    if (!this.status(owner).index)
      throw new ServiceError(409, "Сначала загрузите историю чата.");
    if (this.queries.has(owner) || this.queries.size >= 3)
      throw new ServiceError(429, "Дождитесь предыдущего ответа модели.");
    this.queries.add(owner);
    try {
      return await run({ path: this.path(owner), question, reply });
    } catch (e) {
      throw new ServiceError(503, e.message);
    } finally {
      this.queries.delete(owner);
    }
  }
}

function run(workerData, progress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), {
      workerData,
    });
    worker.on("message", (m) => {
      if (m.error) reject(Error(m.error));
      else if (m.result) resolve(m.result);
      else progress?.(m);
    });
    worker.once("error", () => reject(Error("Ошибка фонового обработчика.")));
    worker.once("exit", () => reject(Error("Обработка прервана.")));
  });
}
