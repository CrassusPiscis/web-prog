export function prepare(data) {
  if (!Array.isArray(data?.messages))
    throw new Error("Нужен JSON-экспорт одного чата Telegram Desktop");
  const messages = [],
    chunks = [],
    seen = new Set();
  for (const m of data.messages) {
    if (m?.type !== "message" || !Number.isSafeInteger(m.id) || seen.has(m.id))
      continue;
    const raw = Array.isArray(m.text)
      ? m.text.map((t) => (typeof t === "string" ? t : t?.text || "")).join("")
      : m.text;
    if (
      typeof raw !== "string" ||
      !m.date ||
      !Number.isFinite(Date.parse(m.date))
    )
      continue;
    const text = raw
      .replace(/[\u200B\uFEFF]/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    seen.add(m.id);
    messages.push({
      id: m.id,
      date: m.date,
      author: String(m.from || m.actor || m.from_id || "Автор неизвестен"),
      text: raw,
    });
    const chars = Array.from(text);
    for (let start = 0; start < chars.length;) {
      let end = Math.min(chars.length, start + 700);
      if (end < chars.length) {
        while (end > start + 500 && chars[end] !== " ") end--;
        if (end === start + 500) end = start + 700;
      }
      chunks.push({ id: m.id, quote: chars.slice(start, end).join("").trim() });
      if (end === chars.length) break;
      start = end - 80;
      // Keep the start of the overlapping word when there is a nearby space.
      const boundary = chars.slice(start - 30, start).lastIndexOf(" ");
      if (boundary >= 0) start -= 29 - boundary;
    }
  }
  if (!chunks.length)
    throw new Error("В экспорте нет текстовых сообщений с ID и датой");
  const dates = messages.map((m) => m.date).sort();
  return {
    messages,
    chunks,
    stats: {
      name: String(data.name || "Telegram"),
      records: data.messages.length,
      messages: messages.length,
      chunks: chunks.length,
      from: dates[0],
      to: dates.at(-1),
    },
  };
}
