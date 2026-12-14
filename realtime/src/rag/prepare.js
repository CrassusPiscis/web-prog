export function splitText(text) {
  const result = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 800, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + 480) end = boundary;
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    result.push(text.slice(start, end).trim());
    if (end === text.length) break;
    start = end - 100;
    if (/[\uDC00-\uDFFF]/.test(text[start])) start++;
  }
  return result;
}

export function prepare(input) {
  if (!Array.isArray(input?.messages))
    throw Error("Нужен JSON-экспорт одного чата Telegram с массивом messages.");
  const messages = [],
    chunks = [],
    seen = new Set();
  const stats = {
    chat: String(input.name || "Telegram").slice(0, 120),
    publicGroup: input.username === "baraholka_vyazma_67",
    records: input.messages.length,
    messages: 0,
    skipped: 0,
    duplicates: 0,
    from: null,
    to: null,
  };
  for (const m of input.messages) {
    const id = Number(m?.id);
    const date = m?.date_unixtime
      ? new Date(Number(m.date_unixtime) * 1000)
      : new Date(m?.date || NaN);
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !Number.isFinite(date.getTime()) ||
      m.type !== "message"
    ) {
      stats.skipped++;
      continue;
    }
    if (seen.has(id)) {
      stats.duplicates++;
      continue;
    }
    seen.add(id);
    const raw = Array.isArray(m.text)
      ? m.text
          .map((x) =>
            typeof x === "string"
              ? x
              : typeof x?.text === "string"
                ? x.text
                : "",
          )
          .join("")
      : typeof m.text === "string"
        ? m.text
        : "";
    const iso = date.toISOString();
    if (!stats.from || iso < stats.from) stats.from = iso;
    if (!stats.to || iso > stats.to) stats.to = iso;
    const author = String(m.from || m.actor || m.from_id || "Автор не указан");
    messages.push({ id, date: iso, author, raw });
    const text = raw
      .replace(/[\u200B\uFEFF]/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    if (!/\p{L}{2}/u.test(text.replace(/https?:\/\/\S+|@\w+/giu, ""))) {
      stats.skipped++;
      continue;
    }
    stats.messages++;
    for (const quote of splitText(text)) chunks.push({ id, quote });
  }
  if (!chunks.length)
    throw Error("В выгрузке нет текстовых сообщений с датой и ID.");
  return { messages, chunks, stats: { ...stats, chunks: chunks.length } };
}
