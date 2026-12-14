import { createRag } from './rag/service.js';
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { RTCPeerConnection } from "werift";
import { AuditLog } from "./audit.js";
import { admin, cookieToken, ServiceError } from "./backend.js";
import { createCommands } from "./commands.js";
import { authorizeService, StudentEventService } from "./studentEvents.js";

const origin = process.env.APP_ORIGIN || "http://localhost:8080";
const secret = process.env.REALTIME_SERVICE_TOKEN;
if (!secret) throw new Error("REALTIME_SERVICE_TOKEN is required");
const audit = new AuditLog(process.env.DATA_DIR || "./data");
await audit.init();
const rag = createRag(audit.directory, origin);
const command = createCommands(audit);
const sessions = new Map();
let stopping = false;
const studentEvents = new StudentEventService(audit, async event => {
  await Promise.all([...sessions.values()].map(async session => {
    if (session.channel?.readyState !== "open") return;
    try {
      await admin(session.token);
      await send(session, { type: "students.changed", event, count: 1 });
    } catch { close(session); }
  }));
});

function close(session) {
  if (session.closed) return;
  session.closed = true;
  sessions.delete(session.id);
  session.pc.close().catch(() => {});
}
async function send(session, value) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > 16384) throw new ServiceError(413, "Ответ превышает лимит сообщения");
  const deadline = Date.now() + 10000;
  while (session.channel?.bufferedAmount > 65536) {
    if (session.closed || Date.now() > deadline) { close(session); throw new Error("Медленный клиент"); }
    await delay(20);
  }
  if (session.closed || session.channel?.readyState !== "open") throw new Error("Канал закрыт");
  session.channel.send(text);
}
function attach(session, channel) {
  if (session.channel || channel.label !== "dormitory") { close(session); return; }
  session.channel = channel;
  channel.onopen = () => { session.lastSeen = Date.now(); send(session, { type: "ready", cursor: audit.cursor }).catch(() => close(session)); };
  channel.onclose = () => close(session);
  channel.onmessage = ({ data }) => {
    if (Buffer.byteLength(data) > 16384 || session.pending >= 8) { close(session); return; }
    session.pending++;
    session.queue = session.queue.then(async () => {
      let message;
      try {
        message = JSON.parse(data.toString());
        if (typeof message.id !== "string" || message.id.length > 80 || typeof message.type !== "string") throw new ServiceError(400, "Неверное сообщение");
        session.lastSeen = Date.now();
        const result = await command(session, message.type, message.payload);
        await send(session, { id: message.id, ok: true, result });
      } catch (error) {
        await send(session, { id: message?.id, ok: false, error: { status: error.status || 503, message: error.status ? error.message : "Нет связи с сервисом. Проверьте журнал перед повтором импорта." } }).catch(() => {});
        if ([401, 403].includes(error.status)) close(session);
      } finally { session.pending--; }
    }).catch(() => close(session));
  };
}
async function readJson(request) {
  let size = 0, data = [];
  for await (const part of request) {
    size += part.length;
    if (size > 65536) throw new ServiceError(413, "Слишком большой запрос");
    data.push(part);
  }
  try { return JSON.parse(Buffer.concat(data).toString()); } catch { throw new ServiceError(400, "Некорректный JSON"); }
}
const server = createServer(async (req, res) => {
  const respond = (status, body) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
  try {
    if (req.url.startsWith('/realtime/rag/')) return await rag.handle(req, respond, readJson);
    if (req.method === "GET" && req.url === "/health") return respond(audit.failed || stopping ? 503 : 200, { ok: !audit.failed && !stopping });
    if (req.method === "POST" && req.url === "/internal/student-events") {
      authorizeService(req.headers["x-service-token"], secret);
      return respond(200, await studentEvents.receive(await readJson(req)));
    }
    if (req.method !== "POST" || !["/realtime/offer", "/realtime/session", "/realtime/close"].includes(req.url)) throw new ServiceError(404, "Маршрут не найден");
    if (req.headers.origin !== origin || req.headers["sec-fetch-site"] === "cross-site") throw new ServiceError(403, "Недопустимый Origin");
    const token = cookieToken(req.headers.cookie);
    const user = await admin(token);
    const body = await readJson(req);
    if (req.url !== "/realtime/offer") {
      const session = sessions.get(body.id);
      if (!session || session.userId !== user.id) throw new ServiceError(404, "Сессия не найдена");
      if (req.url === "/realtime/close") close(session);
      else { session.token = token; session.lastSeen = Date.now(); }
      return respond(200, { ok: true });
    }
    if (sessions.size >= 20 || [...sessions.values()].filter(s => s.userId === user.id).length >= 5) throw new ServiceError(429, "Слишком много подключений");
    if (body.type !== "offer" || typeof body.sdp !== "string" || body.sdp.length > 60000) throw new ServiceError(400, "Ожидается SDP offer");
    const pc = new RTCPeerConnection({ iceServers: [], icePortRange: [40000, 40049],
      iceAdditionalHostAddresses: (process.env.RTC_PUBLIC_IP || "127.0.0.1").split(",") });
    const session = { id: randomUUID(), pc, userId: user.id, token, lastSeen: Date.now(), pending: 0, queue: Promise.resolve() };
    sessions.set(session.id, session);
    pc.onDataChannel.subscribe(channel => attach(session, channel));
    pc.connectionStateChange.subscribe(state => { if (["failed", "closed", "disconnected"].includes(state)) close(session); });
    try {
      await pc.setRemoteDescription({ type: "offer", sdp: body.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      return respond(200, { id: session.id, type: "answer", sdp: pc.localDescription.sdp });
    } catch { close(session); throw new ServiceError(400, "Не удалось согласовать WebRTC"); }
  } catch (error) { respond(error.status || 503, { error: { message: error.status ? error.message : "Node.js или Java временно недоступны" } }); }
});
server.on('upgrade', rag.upgrade);
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.listen(Number(process.env.PORT || 3001), process.env.REALTIME_HOST || "0.0.0.0");

const janitor = setInterval(() => {
  for (const session of sessions.values()) if (Date.now() - session.lastSeen > 60000) close(session);
}, 10000);
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(janitor);
  rag.close();
  const serverClosed = new Promise(resolve => server.close(resolve));
  for (const session of sessions.values()) close(session);
  await serverClosed;
  await audit.close();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
