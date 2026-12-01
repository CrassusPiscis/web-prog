import { randomUUID } from "node:crypto";
import { parseCsv, exportCsv, MAX_BYTES } from "./csv.js";
import { javaRequest, admin, ServiceError } from "./backend.js";

export function createCommands(audit) {
  return async function command(session, type, payload = {}) {
    await admin(session.token); // Java remains the authority for JWT and current roles.
    switch (type) {
      case "ping": return { time: Date.now() };
      case "audit.list": {
        const before = payload.before ?? Number.MAX_SAFE_INTEGER;
        if (!Number.isSafeInteger(before) || before < 1) throw new ServiceError(400, "Неверный курсор журнала");
        return audit.page(before);
      }
      case "csv.export": {
        const snapshot = await javaRequest("/api/realtime/snapshot", session.token);
        if (snapshot.students.some(s => !Number.isSafeInteger(s.isuId))) throw new ServiceError(422, "ИСУ вне безопасного целочисленного диапазона CSV");
        const csv = exportCsv(snapshot.students);
        if (Buffer.byteLength(csv) > MAX_BYTES) throw new ServiceError(413, "Экспорт превышает лимит 1 МиБ");
        // Base64 chunks keep every DataChannel message below 16 KiB, even for Cyrillic.
        const data = Buffer.from(csv).toString("base64");
        session.download = { id: randomUUID(), data, expires: Date.now() + 600000 };
        return { id: session.download.id, chunks: Math.ceil(data.length / 12000), rows: snapshot.students.length, revision: snapshot.revision };
      }
      case "csv.export.chunk": {
        const file = session.download;
        if (!file || file.id !== payload.id || file.expires < Date.now()) throw new ServiceError(404, "Экспорт истёк, повторите");
        if (!Number.isInteger(payload.index) || payload.index < 0 || payload.index >= Math.ceil(file.data.length / 12000)) throw new ServiceError(400, "Неверный номер порции");
        return { data: file.data.slice(payload.index * 12000, (payload.index + 1) * 12000) };
      }
      case "csv.import.start": {
        session.upload = { id: randomUUID(), chunks: [], size: 0, expires: Date.now() + 600000 };
        session.preview = null;
        return { id: session.upload.id };
      }
      case "csv.import.chunk": {
        const file = session.upload;
        if (!file || file.id !== payload.id || file.expires < Date.now()) throw new ServiceError(404, "Загрузка истекла, повторите");
        if (payload.index !== file.chunks.length || typeof payload.data !== "string" || payload.data.length > 12000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload.data)) throw new ServiceError(400, "Неверная порция файла");
        file.size += payload.data.length;
        if (file.size > Math.ceil(MAX_BYTES / 3) * 4) { session.upload = null; throw new ServiceError(413, "CSV больше 1 МиБ"); }
        file.chunks.push(payload.data);
        return { received: file.chunks.length };
      }
      case "csv.import.preview": {
        const file = session.upload;
        if (!file || file.id !== payload.id || file.expires < Date.now()) throw new ServiceError(404, "Сначала загрузите CSV");
        if (!["reject", "skip", "update"].includes(payload.mode)) throw new ServiceError(400, "Неизвестный режим импорта");
        let rows;
        try { rows = parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(file.chunks.join(""), "base64"))); }
        catch (error) { throw new ServiceError(400, error.message); }
        const snapshot = await javaRequest("/api/realtime/snapshot", session.token);
        const ids = new Set(snapshot.students.map(s => s.isuId));
        const conflicts = rows.filter(s => ids.has(s.isuId)).map(s => s.isuId);
        session.preview = { requestId: randomUUID(), revision: snapshot.revision, rows, mode: payload.mode, expires: Date.now() + 600000 };
        return { id: session.preview.requestId, rows: rows.length, conflicts: conflicts.slice(0, 30), conflictCount: conflicts.length,
          created: rows.length - conflicts.length, updated: payload.mode === "update" ? conflicts.length : 0,
          skipped: payload.mode === "skip" ? conflicts.length : 0, canApply: !conflicts.length || payload.mode !== "reject", revision: snapshot.revision };
      }
      case "csv.import.commit": {
        const preview = session.preview;
        if (!preview || preview.requestId !== payload.id || preview.expires < Date.now()) throw new ServiceError(409, "Предпросмотр истёк; загрузите CSV снова");
        // One transaction, expected revision and idempotency key are checked in Java.
        const { expires: _expires, ...batch } = preview;
        return javaRequest("/api/realtime/batch", session.token, { method: "POST", body: JSON.stringify(batch) });
      }
      default: throw new ServiceError(400, "Неизвестная команда");
    }
  };
}
