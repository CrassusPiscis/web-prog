import http from "node:http";
import { RTCPeerConnection } from "werift";
import { DatabaseSync } from "node:sqlite";
import { mkdir, open, unlink, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { stringify } from "csv-stringify/sync";
import { setTimeout as delay } from "node:timers/promises";
const dir = process.env.DATA_DIR || "./data";
await mkdir(dir, { recursive: true });
const db = new DatabaseSync(`${dir}/audit.sqlite`);
db.exec(
  `PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,owner TEXT NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL);`,
);
// An interrupted worker cannot silently look successful after restart.
db.exec(
  "UPDATE jobs SET state='failed' WHERE state IN ('running','uploading')",
);
const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";
const origin = process.env.APP_ORIGIN || "http://localhost:8080";
const peers = new Set();
let pollBusy = false;
const cols = [
  "fullName",
  "group",
  "isuId",
  "dormitory",
  "room",
  "moveInDate",
  "foreigner",
  "notes",
];
function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  throw e;
}
async function java(path, token, options = {}) {
  const response = await fetch(backend + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token
        ? { Authorization: `Bearer ${token}` }
        : { "X-Service-Token": process.env.REALTIME_SERVICE_TOKEN || "" }),
    },
    signal: AbortSignal.timeout(60000),
  });
  const body =
    response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok)
    fail(
      body?.error?.message || `Java HTTP ${response.status}`,
      response.status,
    );
  return body;
}
async function admin(token) {
  const u = await java("/api/users/me", token);
  if (u.role !== "ADMIN") fail("Только ADMIN", 403);
  return u;
}
function job(id, owner) {
  const r = db
    .prepare("SELECT * FROM jobs WHERE id=? AND owner=?")
    .get(id, owner);
  if (!r) fail("Задание не найдено", 404);
  return { ...JSON.parse(r.payload), id: r.id, state: r.state };
}
function save(j) {
  const { owner, ...payload } = j;
  db.prepare(
    "INSERT INTO jobs VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload",
  ).run(j.id, owner, j.state, JSON.stringify(payload));
}
async function send(s, message) {
  if (s.closed || !s.channel || s.channel.readyState !== "open")
    throw Error("Соединение закрыто");
  const deadline = Date.now() + 15000;
  while (s.channel.bufferedAmount > 256 * 1024) {
    if (s.closed || Date.now() > deadline) throw Error("Медленный клиент");
    await delay(20);
  }
  s.channel.send(JSON.stringify(message));
}
function close(s) {
  if (s.closed) return;
  s.closed = true;
  peers.delete(s);
  clearInterval(s.timer);
  s.pc.close();
  if (s.upload) {
    s.upload.file
      .close()
      .then(() => unlink(s.upload.path))
      .catch(() => {});
  }
}
async function poll() {
  if (pollBusy) return;
  pollBusy = true;
  try {
    const after = db
      .prepare("SELECT COALESCE(MAX(id),0) AS id FROM audit")
      .get().id;
    const events = await java(`/internal/student-events?after=${after}`, null);
    for (const event of events) {
      const result = db
        .prepare("INSERT OR IGNORE INTO audit VALUES (?,?)")
        .run(event.id, JSON.stringify(event));
      if (result.changes)
        for (const s of peers)
          if (s.authorized)
            send(s, { type: "student.changed", event }).catch(() => close(s));
    }
  } catch (e) {
    if (!poll.warned) {
      console.error("Audit source unavailable:", e.message);
      poll.warned = true;
    }
  } finally {
    pollBusy = false;
  }
}
setInterval(poll, 1000).unref();
await poll();
function parseFile(path) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./csv-worker.js", import.meta.url), {
      workerData: { path },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(Error("CSV timeout"));
    }, 60000);
    worker.once("message", (m) => {
      clearTimeout(timer);
      m.error ? reject(Error(m.error)) : resolve(m);
    });
    worker.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    worker.once("exit", (code) => {
      if (code !== 0) {
        clearTimeout(timer);
        reject(Error("CSV worker failed"));
      }
    });
  });
}
async function command(s, m) {
  if (
    !m ||
    typeof m.type !== "string" ||
    typeof m.requestId !== "string" ||
    m.requestId.length > 80
  )
    fail("Неверный протокол");
  const user = await admin(s.token);
  if (user.id !== s.user.id) fail("Сессия изменена", 401);
  s.authorized = true;
  s.last = Date.now();
  const owner = String(user.id);
  const reply = (payload = {}) =>
    send(s, { type: "result", requestId: m.requestId, ...payload });
  if (m.type === "ping") return reply({ pong: true });
  if (m.type === "audit.list") {
    const before = Number(m.before) || Number.MAX_SAFE_INTEGER;
    const rows = db
      .prepare("SELECT payload FROM audit WHERE id<? ORDER BY id DESC LIMIT 50")
      .all(before)
      .map((r) => JSON.parse(r.payload));
    return reply({ events: rows });
  }
  if (m.type === "job.status") {
    const j = job(m.jobId, owner);
    j.valid = j.rows?.length;
    j.preview = j.rows?.slice(0, 10);
    delete j.rows;
    j.errorCount = j.errors?.length;
    j.errors = j.errors?.slice(0, 100);
    return reply({ job: j });
  }
  if (m.type === "import.start") {
    if (s.upload) fail("Загрузка уже идёт");
    const size = Number(m.size);
    if (!Number.isInteger(size) || size < 1 || size > 20 * 1024 * 1024)
      fail("Файл должен быть от 1 байта до 20 МБ");
    const revision = (await java("/api/realtime/revision", s.token)).revision;
    const id = randomUUID(),
      path = `${dir}/${id}.csv`;
    const file = await open(path, "wx");
    s.upload = { id, path, file, size, bytes: 0 };
    save({ id, owner, state: "uploading", size, received: 0, revision });
    return reply({ jobId: id });
  }
  if (m.type === "import.chunk") {
    const u = s.upload;
    if (
      !u ||
      m.jobId !== u.id ||
      typeof m.data !== "string" ||
      m.data.length > 24000
    )
      fail("Неверная порция");
    const bytes = Buffer.from(m.data, "base64");
    if (bytes.length > 16384 || u.bytes + bytes.length > u.size)
      fail("Лимит загрузки");
    await u.file.write(bytes);
    u.bytes += bytes.length;
    return reply({ received: u.bytes });
  }
  if (m.type === "import.finish") {
    const u = s.upload;
    if (!u || u.id !== m.jobId || u.bytes !== u.size)
      fail("Не все данные получены");
    await u.file.close();
    s.upload = null;
    let j = job(u.id, owner);
    j.owner = owner;
    j.state = "running";
    save(j);
    await reply({ jobId: j.id, state: "running" });
    try {
      const parsed = await parseFile(u.path);
      j = {
        ...j,
        state: "preview",
        rows: parsed.rows,
        total: parsed.total,
        errors: parsed.errors,
      };
      save(j);
      await send(s, {
        type: "job.progress",
        job: {
          id: j.id,
          state: j.state,
          total: j.total,
          valid: j.rows.length,
          errors: j.errors.slice(0, 100),
          errorCount: j.errors.length,
          preview: j.rows.slice(0, 10),
        },
      }).catch(() => {});
    } catch (e) {
      j.state = "failed";
      j.error = e.message;
      save(j);
      await send(s, {
        type: "job.progress",
        job: { id: j.id, state: j.state, error: j.error },
      }).catch(() => {});
    } finally {
      await unlink(u.path).catch(() => {});
    }
    return;
  }
  if (m.type === "import.commit") {
    const j = job(m.jobId, owner);
    j.owner = owner;
    if (j.state === "completed" || j.state === "completed_with_errors")
      return reply({ job: { ...j, errors: j.errors.slice(0, 100) } });
    if (!["preview", "conflict"].includes(j.state)) fail("Нет предпросмотра");
    if (j.errors.length && !m.acceptErrors)
      fail("Подтвердите пропуск ошибочных строк");
    if (!["reject", "skip", "update"].includes(m.policy))
      fail("Неверная политика");
    try {
      const result = await java("/api/realtime/import", s.token, {
        method: "POST",
        body: JSON.stringify({
          requestId: j.id,
          revision: j.revision,
          rows: j.rows,
          policy: m.policy,
        }),
      });
      j.state = j.errors.length ? "completed_with_errors" : "completed";
      j.result = result;
      delete j.rows;
      save(j);
      const publicJob = { ...j, errors: j.errors.slice(0, 100) };
      return reply({ job: publicJob });
    } catch (e) {
      if (e.status === 409) {
        j.state = "conflict";
        j.error = e.message;
        save(j);
      }
      throw e;
    }
  }
  if (m.type === "export.start") {
    const id = randomUUID();
    let j = { id, owner, state: "running", processed: 0 };
    save(j);
    await reply({ jobId: id });
    try {
      const revision = (await java("/api/realtime/revision", s.token)).revision;
      let page = 0,
        totalPages = 1,
        first = true;
      while (page < totalPages) {
        const result = await java(
          `/api/requests?page=${page}&size=100&sortBy=id&direction=asc`,
          s.token,
        );
        totalPages = result.totalPages;
        const content = stringify(result.items, {
          header: first,
          columns: cols,
          cast: { boolean: (v) => String(v) },
          escape_formulas: true,
        });
        first = false;
        const bytes = Buffer.from(content);
        for (let i = 0; i < bytes.length; i += 12000)
          await send(s, {
            type: "export.chunk",
            jobId: id,
            data: bytes.subarray(i, i + 12000).toString("base64"),
          });
        j.processed += result.items.length;
        await send(s, {
          type: "job.progress",
          job: {
            id,
            state: "running",
            processed: j.processed,
            total: result.total,
          },
        });
        page++;
      }
      if ((await java("/api/realtime/revision", s.token)).revision !== revision)
        fail("Данные изменились во время экспорта. Повторите выгрузку.", 409);
      j.state = "completed";
      save(j);
      await send(s, { type: "export.done", jobId: id, processed: j.processed });
    } catch (e) {
      j.state = "failed";
      j.error = e.message;
      save(j);
      await send(s, { type: "export.failed", jobId: id, error: e.message });
    }
    return;
  }
  fail("Неизвестная команда");
}
async function body(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 128000) fail("Слишком большой запрос", 413);
  }
  return JSON.parse(text);
}
http
  .createServer(async (req, res) => {
    try {
      if (req.url === "/realtime/health" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
        return;
      }
      if (req.url !== "/realtime/session" || req.method !== "POST")
        fail("Not found", 404);
      if (req.headers.origin !== origin) fail("Origin запрещён", 403);
      if (peers.size >= 16) fail("Слишком много соединений", 429);
      const cookies = Object.fromEntries(
        (req.headers.cookie || "").split(";").map((v) => {
          const i = v.indexOf("=");
          return [v.slice(0, i).trim(), v.slice(i + 1)];
        }),
      );
      const token = cookies.dormitory_access;
      const user = await admin(token);
      const offer = await body(req);
      if (offer.type !== "offer" || typeof offer.sdp !== "string")
        fail("Invalid SDP");
      const pc = new RTCPeerConnection({
        iceServers: [],
        icePortRange: [40000, 40049],
        iceAdditionalHostAddresses: [process.env.RTC_PUBLIC_IP || "127.0.0.1"],
      });
      const s = {
        pc,
        token,
        user,
        closed: false,
        last: Date.now(),
        authorized: false,
        queued: 0,
      };
      peers.add(s);
      s.timer = setInterval(async () => {
        if (Date.now() - s.last > 60000) return close(s);
        try {
          await admin(s.token);
        } catch {
          close(s);
        }
      }, 15000);
      pc.connectionStateChange.subscribe((state) => {
        if (["closed", "failed"].includes(state)) close(s);
      });
      pc.onDataChannel.subscribe((channel) => {
        if (s.channel || channel.label !== "dormitory") {
          close(s);
          return;
        }
        s.channel = channel;
        let queue = Promise.resolve();
        channel.onMessage.subscribe((raw) => {
          if (Buffer.byteLength(raw) > 32000 || s.queued >= 8) {
            close(s);
            return;
          }
          s.queued++;
          queue = queue
            .then(() => command(s, JSON.parse(raw.toString())))
            .catch(async (e) => {
              try {
                const m = JSON.parse(raw.toString());
                await send(s, {
                  type: "error",
                  requestId: m.requestId,
                  status: e.status || 400,
                  error: e.message,
                });
              } catch {}
              if ([401, 403].includes(e.status)) close(s);
            })
            .finally(() => s.queued--);
        });
      });
      try {
        await pc.setRemoteDescription(offer);
        await pc.setLocalDescription(await pc.createAnswer());
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(pc.localDescription));
      } catch (e) {
        close(s);
        throw e;
      }
    } catch (e) {
      res.writeHead(e.status || 500, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(
        JSON.stringify({
          error: e.status ? e.message : "Сервис временно недоступен",
        }),
      );
    }
  })
  .listen(3001, "0.0.0.0", () => console.log("Realtime listening on 3001"));
