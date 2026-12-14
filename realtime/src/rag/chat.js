import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { ServiceError } from "../backend.js";

export function messageText(raw) {
  const text = raw.trim();
  if (!text || text.length > 600)
    throw new ServiceError(400, "Введите от 1 до 600 символов");
  return text;
}

export class Room {
  constructor(dir) {
    this.db = new DatabaseSync(join(dir, "room.sqlite"));
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, author TEXT, text TEXT, date TEXT)",
    );
    if (
      !this.db
        .prepare("PRAGMA table_info(posts)")
        .all()
        .some((col) => col.name === "metadata")
    )
      this.db.exec("ALTER TABLE posts ADD COLUMN metadata TEXT");
  }
  recent(viewer) {
    return this.db
      .prepare(
        "SELECT id, owner=? AS mine, author, text, date, metadata FROM posts ORDER BY id DESC LIMIT 100",
      )
      .all(viewer)
      .reverse()
      .map(({ metadata, ...post }) =>
        metadata ? { ...post, ...JSON.parse(metadata) } : post,
      );
  }
  post({ owner, username }, raw, meta) {
    const text = messageText(raw);
    const date = new Date().toISOString();
    if (
      this.db
        .prepare("SELECT count(*) AS n FROM posts WHERE owner=? AND date>?")
        .get(owner, new Date(Date.now() - 10000).toISOString()).n >= 8
    )
      throw new ServiceError(
        429,
        "Слишком много сообщений. Подождите несколько секунд.",
      );
    const { lastInsertRowid: id } = this.db
      .prepare(
        "INSERT INTO posts(owner,author,text,date,metadata) VALUES(?,?,?,?,?)",
      )
      .run(owner, username, text, date, meta ? JSON.stringify(meta) : null);
    this.db.prepare("DELETE FROM posts WHERE id<=?").run(id - 100);
    return { id, author: username, text, date, ...meta };
  }
  close() {
    this.db.close();
  }
}

// Archive and assistant history live inside the account's own index.
export function archive(path, before) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=1000");
    const rows = db
      .prepare(
        "SELECT id,author,date,substr(raw,1,4096) AS text FROM messages WHERE id < ? AND trim(raw) <> '' ORDER BY id DESC LIMIT 31",
      )
      .all(before || Number.MAX_SAFE_INTEGER);
    const more = rows.length > 30;
    const items = rows.slice(0, 30).reverse();
    const turns =
      !before &&
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='turns'",
        )
        .get()
        ? db
            .prepare("SELECT body FROM turns ORDER BY id DESC LIMIT 40")
            .all()
            .reverse()
            .map((r) => JSON.parse(r.body))
        : [];
    return { items, more, turns };
  } finally {
    db.close();
  }
}

export function saveTurn(db, turn) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS turns(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT)",
  );
  const { lastInsertRowid: id } = db
    .prepare("INSERT INTO turns(body) VALUES(?)")
    .run(JSON.stringify(turn));
  db.prepare("DELETE FROM turns WHERE id<=?").run(id - 40);
}
