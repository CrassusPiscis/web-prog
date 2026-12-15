// A short price or attribute may belong to a listing, but a new item must stay separate.
const detail = /^(?:(?:цена|стоимость|отдам за|за|будет|по)\s*[:—-]?\s*)?\d[\d .,]*(?:₽|р(?:уб(?:лей|ля|ль)?)?|т\.?\s*р|тыс(?:яч[аиу]?)?|к)?(?:[\s,.!]*(?:торг(?: возможен)?|возможен торг|за (?:всё|все|штуку)))?[\s,.!]*$/iu;
const attribute = /^(?:торг|возможен торг|без торга|самовывоз|размер|цвет|пробег|состояние|доставка|год выпуска|марка|модель|в наличии|продано)(?:$|[\s.:,!—-])/iu;
function continuation(text, explicit) {
  if (text.length > 180 || /[?]|куплю|продам|продаю|ищу|заберу|предлагаю|обменяю/iu.test(text)) return false;
  if (attribute.test(text)) return true;
  if (!detail.test(text) || text.replace(/\D/g, "").length > 8) return false;
  // Avoid treating an isolated year or size as a price without a reply or currency.
  return explicit || !/^(?:\d{1,2}|19\d\d|20\d\d)$/.test(text);
}

export function relationships(messages) {
  const seen = new Map(), links = [];
  let previous;
  for (const m of messages) {
    const text = m.raw.replace(/\s+/g, " ").trim();
    const parent = m.replyTo ? seen.get(m.replyTo) : null;
    const nearby = previous && previous.sender === m.sender && m.position === previous.position + 1 &&
      m.time >= previous.time && m.time - previous.time <= 120000;
    const prior = m.replyTo ? parent : nearby ? previous : null;
    const root = prior?.root;
    const node = { id: m.id, sender: m.sender, position: m.position, time: m.time, text };
    // A bare number in response to a size question isn't evidence of a price.
    const ambiguous = parent && /^\d+$/.test(text) &&
      /размер|пробег|диагонал|какой год|сколько лет/iu.test(parent.text) &&
      !/цен|руб|стоит/iu.test(parent.text);
    const conflict = !parent && root && detail.test(text) &&
      /(?:цен[аы]|за)\s*[:—-]?\s*\d|\d\s*(?:руб|₽|тыс|тр|р(?:\s|$))/iu.test(root.text);
    if (root && root.sender && m.sender === root.sender &&
        m.raw.length <= 300 && !conflict && !ambiguous && root.time <= m.time && continuation(text, !!parent)) {
      node.root = root;
      links.push({ id: m.id, root: root.id, parent: prior.id, kind: parent ? "reply" : "next" });
    } else if (parent && root && m.sender !== root.sender &&
               !/продам|продаю/iu.test(text) &&
               (text.includes("?") || /цен|сколько|поч[её]м|заберу|куплю|предлагаю|фото|размер|стоит|торг|дам|беру|возьму|\d/iu.test(text))) {
      // Route through the buyer's question, never use their proposed amount as seller evidence.
      node.root = root;
      links.push({ id: m.id, root: root.id, parent: prior.id, kind: "comment" });
    } else if (/\p{L}/u.test(text) && !/[?]|куплю|ищу|заберу|забираю|кто прода|у кого есть/iu.test(text) &&
               !detail.test(text) && !/^(?:торг|возможен торг|самовывоз)$/iu.test(text)) {
      node.root = { id: m.id, time: m.time, sender: m.sender, text };
    }
    previous = node;
    seen.set(m.id, node);
  }
  return links;
}

export function saveLinks(db, messages, links = relationships(messages)) {
  db.exec("CREATE TABLE IF NOT EXISTS message_links(id INTEGER PRIMARY KEY,root INTEGER,parent INTEGER,kind TEXT); DELETE FROM message_links");
  const insert = db.prepare("INSERT INTO message_links VALUES(?,?,?,?)");
  for (const l of links) insert.run(l.id, l.root, l.parent, l.kind);
}

export function readLinks(db) {
  const roots = new Map(), details = new Map();
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='message_links'").get()) {
    const rows = db.prepare(
      "SELECT l.*,m.author,m.date,m.raw AS quote FROM message_links l JOIN messages m ON m.id=l.id ORDER BY m.date,m.id"
    );
    for (const { root, ...item } of rows.iterate()) {
      roots.set(item.id, root);
      if (item.kind === "comment") continue;
      if (!details.has(root)) details.set(root, []);
      details.get(root).push(item);
    }
  }
  return { roots, details };
}

export function withDetails(row, details, target) {
  const list = details.get(row.id);
  if (!list) return row;
  const selected = list.slice(-4);
  const [quote, merged] = row.quote.split("\n");
  const requested = list.find((x) => x.id === target) ?? list.find(x =>
    merged && x.quote.replace(/\s+/gu, " ").trim() === merged);
  if (requested && !selected.includes(requested)) selected[0] = requested;
  return { ...row, quote, followups: selected };
}
