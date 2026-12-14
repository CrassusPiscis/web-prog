import { DatabaseSync } from "node:sqlite";

export function openIndex(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,author TEXT,date TEXT,text TEXT);
    CREATE TABLE IF NOT EXISTS chunks(id INTEGER REFERENCES messages(id),quote TEXT,vector BLOB);
    CREATE TABLE IF NOT EXISTS metadata(value TEXT);`);
  return db;
}
