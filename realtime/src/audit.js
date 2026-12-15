import { mkdir, open, readFile, truncate } from "node:fs/promises";
import { join } from "node:path";

export class AuditLog {
  constructor(directory) {
    this.directory = directory;
    this.events = [];
    this.byEventId = new Map();
    this.tail = Promise.resolve();
  }
  get cursor() { return this.events.at(-1)?.id ?? 0; }
  async init() {
    await mkdir(this.directory, { recursive: true });
    this.path = join(this.directory, "audit.jsonl");
    let data;
    try { data = await readFile(this.path); }
    catch (e) { if (e.code !== "ENOENT") throw e; data = Buffer.alloc(0); }
    // Discard only an incomplete final append. A sender with no ACK may retry it.
    const end = data.lastIndexOf(10) + 1;
    if (end < data.length) await truncate(this.path, end);
    for (const line of data.subarray(0, end).toString("utf8").split("\n").filter(Boolean)) {
      const event = JSON.parse(line);
      if (!Number.isSafeInteger(event.id) || event.id <= this.cursor) throw new Error("Повреждён порядок журнала аудита");
      this.events.push(event);
      if (event.eventId) this.byEventId.set(event.eventId, event);
    }
    this.file = await open(this.path, "a");
  }
  append(source) {
    const work = this.tail.then(async () => {
      const existing = this.byEventId.get(source.eventId);
      if (existing) return { event: existing, inserted: false };
      if (this.failed) throw this.failed;
      const event = { ...source, id: this.cursor + 1 };
      try {
        await this.file.writeFile(JSON.stringify(event) + "\n");
        await this.file.sync();
      } catch (error) {
        // After a partial I/O failure stop appending until recovery on restart.
        this.failed = error;
        throw error;
      }
      this.events.push(event);
      this.byEventId.set(event.eventId, event);
      return { event, inserted: true };
    });
    this.tail = work.catch(() => {});
    return work;
  }
  page(before = Number.MAX_SAFE_INTEGER) {
    const end = this.events.findIndex(e => e.id >= before);
    const subset = end < 0 ? this.events : this.events.slice(0, end);
    const events = subset.slice(-10).reverse();
    return { events, nextBefore: subset.length > 10 ? events.at(-1).id : null, cursor: this.cursor };
  }
  async close() { await this.tail; await this.file.close(); }
}
