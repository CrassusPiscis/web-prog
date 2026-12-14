import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { Room, archive, messageText } from "./chat.js";
import { Conversation } from "./conversation.js";
import { publicSample } from "./participants.js";
import { open, rm } from "node:fs/promises";
import { WebSocketServer } from "ws";
import { cookieToken, javaRequest, ServiceError } from "../backend.js";
import { RagQueue } from "./queue.js";

async function identify(req, origin) {
  if (
    req.headers.origin !== origin ||
    req.headers["sec-fetch-site"] === "cross-site"
  )
    throw new ServiceError(403, "Недопустимый Origin");
  const token = cookieToken(req.headers.cookie);
  if (!token) throw new ServiceError(401, "Войдите в систему");
  const user = await javaRequest("/api/users/me", token);
  if (user?.id == null) throw new ServiceError(401, "Сессия истекла");
  return {
    owner: createHash("sha256").update(String(user.id)).digest("hex"),
    username: user.username,
  };
}

export function createRag(origin, dir) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const queue = new RagQueue(dir, (owner, job) => {
    for (const ws of sockets.clients)
      if (ws.owner === owner && ws.readyState === 1)
        ws.send(JSON.stringify(job));
  });
  const room = new Room(dir);
  function publish(post, owner) {
    for (const ws of sockets.clients) {
      if (ws.readyState !== 1) continue;
      if (ws.bufferedAmount > 1024 * 1024) {
        ws.terminate();
        continue;
      }
      ws.send(
        JSON.stringify({
          type: "room.post",
          item: { ...post, mine: Number(owner === ws.owner) },
        }),
      );
    }
  }
  const conversation = new Conversation(room, publish, (author, only) => {
    const event = JSON.stringify({ type: "room.typing", author });
    for (const ws of only ? [only] : sockets.clients)
      if (ws.readyState === 1) ws.send(event);
  });
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 25000);
  return {
    attach(server) {
      server.on("upgrade", async (req, socket, head) => {
        socket.on("error", () => socket.destroy());
        if (req.url !== "/realtime/rag/events") return socket.destroy();
        try {
          const { owner } = await identify(req, origin);
          sockets.handleUpgrade(req, socket, head, (ws) => {
            ws.owner = owner;
            ws.alive = true;
            ws.on("pong", () => (ws.alive = true));
            ws.on("error", () => ws.terminate());
            ws.send(JSON.stringify(queue.status(owner)));
            ws.send(
              JSON.stringify({
                type: "room.history",
                items: room.recent(owner),
              }),
            );
            ws.on("message", (data, binary) => {
              if (binary) return;
              const cmd = data.toString();
              if (cmd === "room.enter" || cmd === "room.leave")
                conversation.watch(ws, cmd === "room.enter");
            });
            ws.once("close", () => conversation.watch(ws, false));
            const expiry = setTimeout(() => ws.close(1000), 240000);
            ws.once("close", () => clearTimeout(expiry));
          });
        } catch {
          socket.destroy();
        }
      });
    },
    close() {
      clearInterval(heartbeat);
      conversation.close();
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      room.close();
    },
    async handle(req, respond) {
      if (req.method !== "POST") throw new ServiceError(405, "Требуется POST");
      const user = await identify(req, origin);
      const { owner } = user;
      if (req.url === "/realtime/rag/room")
        return respond(200, room.recent(owner));
      if (req.url === "/realtime/rag/sample") {
        try {
          return respond(200, await publicSample());
        } catch {}
        throw new ServiceError(
          503,
          "Не удалось прочитать публичный пример Вязьмы. Проверьте файл vyazma.json или загрузите свой JSON.",
        );
      }
      const history = req.url.match(
        /^\/realtime\/rag\/archive(?:\?before=(\d{1,15}))?$/,
      );
      if (history) {
        if (!queue.status(owner).index)
          throw new ServiceError(409, "Сначала загрузите историю чата.");
        return respond(200, archive(queue.path(owner), Number(history[1])));
      }
      if (req.url === "/realtime/rag/status")
        return respond(200, queue.status(owner));
      const ask = req.url.match(
        /^\/realtime\/rag\/ask(?:\?reply=(\d{1,15}))?$/,
      );
      if (ask || req.url === "/realtime/rag/post") {
        const parts = [];
        let size = 0;
        for await (const part of req) {
          size += part.length;
          if (size > 8192)
            throw new ServiceError(413, "Слишком длинный вопрос");
          parts.push(part);
        }
        const text = messageText(Buffer.concat(parts).toString("utf8"));
        if (!ask) {
          const post = room.post(user, text);
          publish(post, owner);
          conversation.receive(post);
          return respond(201, { ...post, mine: 1 });
        }
        const reply = Number(ask[1]) || null;
        return respond(200, await queue.ask(owner, text, reply));
      }
      if (req.url !== "/realtime/rag/index")
        throw new ServiceError(404, "Маршрут не найден");
      const file = join(dir, randomUUID() + ".upload");
      try {
        const out = await open(file, "wx", 0o600);
        let size = 0;
        try {
          for await (const part of req) {
            size += part.length;
            if (size > 64 * 1024 * 1024)
              throw new ServiceError(413, "Лимит файла — 64 МБ");
            await out.writeFile(part);
          }
        } finally {
          await out.close();
        }
        if (!size) throw new ServiceError(400, "Файл пуст");
        return respond(202, queue.enqueue(owner, file));
      } catch (e) {
        await rm(file, { force: true });
        throw e;
      }
    },
  };
}
