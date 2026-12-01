import { timingSafeEqual } from "node:crypto";
import { ServiceError } from "./backend.js";

export function authorizeService(provided, expected) {
  const actual = Buffer.from(typeof provided === "string" ? provided : "");
  const secret = Buffer.from(expected || "");
  if (!secret.length || actual.length !== secret.length || !timingSafeEqual(actual, secret))
    throw new ServiceError(401, "Недопустимое служебное подключение");
}

function validate(body) {
  if (!body || typeof body !== "object" ||
      typeof body.eventId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.eventId) ||
      !["created", "updated", "deleted"].includes(body.action) ||
      !Number.isSafeInteger(body.revision) || body.revision < 1 ||
      !Number.isSafeInteger(body.studentId) || body.studentId < 1 ||
      typeof body.studentName !== "string" || !body.studentName.trim() || body.studentName.length > 255 ||
      typeof body.actor !== "string" || !body.actor.trim() || body.actor.length > 100 ||
      typeof body.createdAt !== "string" || !Number.isFinite(Date.parse(body.createdAt)))
    throw new ServiceError(400, "Некорректное событие студента");
  const { eventId, revision, action, studentId, studentName, actor, createdAt } = body;
  return { eventId, revision, action, studentId, studentName, actor, createdAt };
}

/** Application layer: validates, persists, then notifies once per accepted event. */
export class StudentEventService {
  constructor(audit, broadcast) { this.audit = audit; this.broadcast = broadcast; }
  async receive(body) {
    const result = await this.audit.append(validate(body));
    if (result.inserted) await this.broadcast(result.event);
    return { id: result.event.id, duplicate: !result.inserted };
  }
}
