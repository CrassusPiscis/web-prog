export class ServiceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export async function javaRequest(path, token, options = {}) {
  const response = await fetch(`${process.env.BACKEND_URL || "http://127.0.0.1:8000"}${path}`, {
    ...options,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(30000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ServiceError(response.status, body?.error?.message || "Java-сервис отклонил запрос");
  return body;
}
export async function admin(token) {
  if (!token) throw new ServiceError(401, "Войдите в систему");
  const user = await javaRequest("/api/users/me", token);
  if (user.role !== "ADMIN") throw new ServiceError(403, "Нужна роль ADMIN");
  return user;
}
export function cookieToken(header = "") {
  return header.split(";").map(s => s.trim()).find(s => s.startsWith("dormitory_access="))?.slice("dormitory_access=".length);
}
