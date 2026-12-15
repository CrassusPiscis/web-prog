import { setTimeout as wait } from "node:timers/promises";
import {
  compose,
  listings,
  opener,
  publicSample,
  speaker,
  responders,
} from "./participants.js";

// A single scheduler serves the entire room, regardless of tab count.
export class Conversation {
  constructor(room, publish, typing, options = {}) {
    this.room = room;
    this.publish = publish;
    this.typing = typing;
    this.catalog =
      options.catalog ??
      publicSample()
        .then(listings)
        .catch(() => []);
    this.respond = options.respond ?? compose;
    this.timing = {
      first: 7000,
      pause: 75000,
      follow: 4200,
      reply: 450,
      between: options.timing?.reply ?? 1150,
      typing: 1350,
      ...options.timing,
    };
    this.vary = options.timing
      ? (ms) => ms
      : (ms) => Math.round(ms * (0.78 + Math.random() * 0.55));
    this.queue = [];
    this.viewers = new Set();
    this.idlePairs = 0;
    this.stopped = false;
    this.started = false;
  }
  watch(ws, active) {
    if (this.stopped) return;
    const wasEmpty = !this.viewers.size;
    if (active) this.viewers.add(ws);
    else this.viewers.delete(ws);
    if (!this.viewers.size) {
      this.cancelBackground();
      return;
    }
    if (!active) return;
    if (this.writing) this.typing(this.writing, ws);
    if (!wasEmpty) return;
    // Answer the last unanswered greeting when installing on an existing room.
    if (!this.started) {
      this.started = true;
      const last = this.room.recent("").at(-1);
      if (last && !last.bot && !this.queue.length && !this.busy) {
        this.receive(last);
        return;
      }
    }
    this.scheduleIdle();
  }
  cancelBackground() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.backgroundRequest?.abort();
  }
  scheduleIdle() {
    if (
      this.stopped ||
      this.busy ||
      this.queue.length ||
      !this.viewers.size ||
      this.idleTimer ||
      this.idlePairs >= 3
    )
      return;
    const recent = this.room.recent("");
    const last = recent.at(-1);
    const afterUser =
      last?.replyTo && recent.some((m) => !m.bot && m.id === last.replyTo.id);
    const wait = this.follow
      ? this.timing.follow
      : this.idlePairs === 0 && !afterUser
        ? this.timing.first
        : last?.bot
          ? Math.max(
              this.timing.first,
              (afterUser ? this.timing.pause * 0.7 : this.timing.pause) -
                (Date.now() - Date.parse(last.date)),
            )
          : this.timing.first;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.run(true);
    }, this.vary(wait));
    this.idleTimer.unref?.();
  }
  receive(post) {
    if (this.stopped) return;
    this.started = true;
    this.cancelBackground();
    this.follow = false;
    this.idlePairs = 0;
    // Coalesce a burst from one sender, keeping the preceding lines as context.
    if (this.queue.at(-1)?.author === post.author) this.queue.pop();
    if (this.queue.length >= 12) this.queue.shift();
    this.queue.push(post);
    this.pump();
  }
  pump() {
    if (this.stopped || this.busy || this.next) return;
    if (!this.queue.length) {
      this.scheduleIdle();
      return;
    }
    this.next = setTimeout(() => {
      this.next = null;
      this.run(false);
    }, this.vary(this.timing.reply));
  }
  async run(idle) {
    if (this.stopped || this.busy) return;
    this.busy = true;
    const controller = new AbortController();
    this.current = controller;
    if (idle) this.backgroundRequest = controller;
    const signal = controller.signal;
    try {
      const history = this.room.recent("");
      const target = idle ? history.at(-1) : this.queue.shift();
      const starting = idle && !this.follow;
      const context = idle ? history : history.filter((m) => m.id <= target.id);
      if (!idle && context.at(-1)?.id !== target.id) context.push(target);
      const round = idle
        ? [
            speaker(
              starting ? "" : target.text,
              context,
              starting ? undefined : target.author,
            ),
          ]
        : responders(target.text, context);
      const catalog = await this.catalog;
      const earlier = [];
      let drafts;
      for (const person of round) {
        if (earlier.length) {
          if (this.queue.length) break;
          // A fresh user message takes priority over remaining reactions.
          this.backgroundRequest = controller;
          await wait(this.vary(this.timing.between), undefined, { signal });
        }
        if (signal.aborted) return;
        this.writing = person.name;
        this.typing(person.name);
        try {
          const reply = starting
            ? opener(
                catalog,
                history,
                this.idlePairs === 1 ||
                  (this.idlePairs === 0 && Math.random() < 0.5),
                person,
              )
            : (drafts?.get(person.name) ??
              this.respond(
                person,
                context,
                catalog,
                AbortSignal.any([signal, AbortSignal.timeout(18000)]),
                [...earlier],
                round,
              ));
          const [body] = await Promise.all([
            reply,
            wait(this.vary(this.timing.typing), undefined, { signal }),
          ]);
          if (this.stopped || signal.aborted || (idle && !this.viewers.size))
            return;
          if (
            !body ||
            earlier.some(
              (m) =>
                m.text.trim().toLowerCase() === body.text.trim().toLowerCase(),
            )
          )
            continue;
          if (body.drafts) drafts = body.drafts;
          const metadata = { bot: true };
          if (body.source) metadata.source = body.source;
          if (!starting)
            metadata.replyTo = {
              id: target.id,
              author: target.author,
              text: target.text.slice(0, 95),
            };
          const item = this.room.post(
            { owner: "bot:" + person.name, username: person.name },
            body.text,
            metadata,
          );
          earlier.push(item);
          this.publish(item);
          if (idle) {
            this.follow = starting;
            if (!starting) this.idlePairs++;
          }
        } finally {
          this.writing = null;
          if (!this.stopped) this.typing(null);
        }
      }
    } catch (error) {
      if (!signal.aborted) console.warn("Room participant failed", error.name);
    } finally {
      this.busy = false;
      this.current = null;
      this.backgroundRequest = null;
      if (!this.stopped) this.pump();
    }
  }
  close() {
    this.stopped = true;
    clearTimeout(this.next);
    this.cancelBackground();
    this.current?.abort();
    this.viewers.clear();
  }
}
