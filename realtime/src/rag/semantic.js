import { splitText } from "./telegram.js";

// Scores are cosine similarities of L2-normalized BGE-M3 vectors.
export const similarityThreshold = 0.58;
const offer = /^#?(?:также\s+|ещё\s+|еще\s+)?(?:продам|продаю|продаётся|продается|отдам|куплю|ищу)\s/iu;
const attribute = /^(?:отдам за|продаю за|продам за|цена|стоимость|торг|возможен|состояние|размер|цвет|пробег|самовывоз|доставка|телефон|звонить|пишите|работает|в комплекте|за\s+\d|[\d\s.,]+(?:₽|руб|тыс|р\.?$))(?=$|[\s:.,!—-])/iu;

export function units(raw) {
  const parts = raw.replace(/(^|\n)\s*(\d{1,2})\.\s+(?=\p{L})/gu,"$1$2.\u00a0").replace(/[\u200B\uFEFF]/gu, "").split(/\r?\n+|(?<=[.!?;])[ \t]+/u);
  const groups = [];
  for (const part of parts) {
    const s = part.replace(/\s+/gu, " ").trim();
    if (!s) continue;
    const words = s.match(/\p{L}{2,}/gu) || [];
    const heading = offer.test(s) || words.length >= 3 ||
      (words.length && /\d[\d ]*\s*(?:₽|руб|тыс|р\.?$)/iu.test(s));
    if (groups.length && (!heading || attribute.test(s))) {
      groups[groups.length - 1] += " " + s;
    } else groups.push(s);
  }
  return groups;
}

// Keep prices and short specifications with the preceding sentence. Use the
// original quotes for embedding so one-unit chunks can reuse the cached vector.
export function planSplit(messages) {
  const plans = new Map(), probes = new Set();
  for (const { id, raw } of messages) {
    const parts = units(raw);
    const explicit = s => offer.test(s) && !attribute.test(s) && !/^(?:продам|продаю|отдам) (?:в связи|по причине|дешево|срочно|за )/iu.test(s);
    const priced = s => /\d\s*(?:руб|₽|тыс|р\.?(?:\s|$))/iu.test(s);
    const second = parts.slice(1).find(explicit);
    const multiple = (second && (explicit(parts[0]) || priced(parts[0]) || /^(также|ещ[её])\s/iu.test(second))) ||
      parts.filter(priced).length >= 2;
    if (!multiple && raw.length <= 700) continue;
    const groups = [];
    for (const part of parts) {
      const last = groups.at(-1);
      if (last && last.length < 180 && !(multiple && (explicit(part) || priced(part)))) {
        groups[groups.length-1] += " " + part;
      } else groups.push(part);
    }
    if (groups.length > 1 && /[:：]$/u.test(groups[0]) && groups[0].length < 50) {
      groups.splice(0, 2, groups[0] + " " + groups[1]);
    }
    if (groups.length < 2) continue;
    const keys = groups.map(s => Array.from(s).slice(0, 700).join(""));
    for (const key of keys) probes.add(key);
    plans.set(id, { groups, keys });
  }
  return { plans, probes };
}

export function semanticChunks(original, plans, vectorFor) {
  const chunks = [], done = new Set();
  let boundaries = 0, splitMessages = 0;
  for (const row of original) {
    const { id } = row;
    const plan = plans.get(id);
    if (!plan) {
      chunks.push(row);
      continue;
    }
    if (done.has(id)) continue;
    done.add(id);
    const { groups, keys } = plan;
    const before = boundaries;
    let previous = vectorFor(keys[0]), block = [groups[0]];
    const emit = () => {
      for (const quote of splitText(block.join(" "))) chunks.push({ id, quote });
    };
    for (let i = 1; i < groups.length; i++) {
      const current = vectorFor(keys[i]);
      const newListing = offer.test(groups[i]) || /^\d+[.)]\s/u.test(groups[i]);
      const threshold = newListing ? 0.74 : similarityThreshold;
      if (cosine(previous, current) < threshold) {
        emit();
        block = [];
        boundaries++;
      }
      block.push(groups[i]);
      previous = current;
    }
    emit();
    if (boundaries > before) splitMessages++;
  }
  return { chunks, boundaries, splitMessages };
}

function cosine(a, b) {
  if (a.length !== b.length) throw Error("Несовместимые эмбеддинги");
  let score = 0;
  for (let j = 0; j < a.length; j++) score += a[j] * b[j];
  return score;
}

// A newline separates original quotes: prepare() normalizes their own whitespace.
// Keep separate source IDs in message_links, even with one shared embedding.
export function mergeRelated(chunks, messages, links, vectorFor) {
  const single = new Map();
  for (const row of chunks) single.set(row.id, single.has(row.id) ? null : row);
  const linked = new Map(links.map(l => [l.id, l]));
  const parents = new Set(links.map(l => l.root));
  const removed = new Set();
  let semantic = 0;
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i], prev = messages[i - 1];
    const link = linked.get(m.id);
    if (link?.kind === "comment" || parents.has(m.id)) continue;
    const root = link?.root ?? prev.id;
    const a = single.get(root), b = single.get(m.id);
    if (!a || !b || removed.has(root) || a.quote.includes("\n") ||
        Array.from(a.quote + "\n" + b.quote).length > 700) continue;
    // Repeated bot templates look similar even when they describe unrelated items.
    if (!link && (/тип сделки|контакт\s*:|#(?:продам|отдам)|продано/iu.test(a.quote + " " + b.quote) ||
        /продам|продаю|отдам|другой|ещё один|еще один/iu.test(b.quote) ||
        (/\d/.test(a.quote) && /\d/.test(b.quote) && !/^(?:у него|у неё|у нее|в комплекте|работает|высота|ширина|длина|покупал)/iu.test(b.quote)))) continue;
    if (!link && (!m.sender || m.sender !== prev.sender || m.replyTo || linked.has(prev.id) ||
        m.position !== prev.position + 1 || m.time < prev.time || m.time - prev.time > 120000 ||
        offer.test(b.quote) || /[?]|куплю|ищу|заберу/iu.test(a.quote + b.quote) ||
        !/\p{L}{3}/u.test(b.quote) || !/прода[юм]|отдам/iu.test(a.quote))) continue;
    const score = cosine(vectorFor(a.quote), vectorFor(b.quote));
    // Short prices have low semantic similarity; require a verified seller link.
    if (score < (link ? 0.35 : 0.66) || score > 0.985) continue;
    if (!link) {
      links.push({ id: m.id, root, parent: root, kind: "semantic" });
      semantic++;
    }
    a.quote += "\n" + b.quote;
    removed.add(m.id);
  }
  return { chunks: chunks.filter(row => !removed.has(row.id)), merged: removed.size, semantic };
}
