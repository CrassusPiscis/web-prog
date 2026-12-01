export const COLUMNS = ["fullName", "group", "isuId", "dormitory", "room", "moveInDate", "foreigner", "notes"];
export const MAX_BYTES = 1024 * 1024;
export const MAX_ROWS = 2000;

// RFC 4180 state machine: quoted separators/newlines, doubled quotes, UTF-8 BOM.
export function parseCsv(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES) throw new Error("CSV должен быть не больше 1 МиБ");
  text = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  const endField = () => { row.push(field); field = ""; closed = false; };
  const endRow = () => {
    endField(); rows.push(row); row = [];
    if (rows.length > MAX_ROWS + 1) throw new Error(`Не более ${MAX_ROWS} строк`);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else field += ch;
    } else if (ch === '"') {
      if (field || closed) throw new Error("Кавычка внутри неэкранированного поля");
      quoted = true;
    } else if (ch === ",") endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      if (closed) throw new Error("Лишний символ после закрывающей кавычки");
      field += ch;
    }
  }
  if (quoted) throw new Error("Незакрытая кавычка в CSV");
  if (row.length || field || closed) endRow();
  if (JSON.stringify(rows.shift()) !== JSON.stringify(COLUMNS)) throw new Error(`Ожидается заголовок: ${COLUMNS.join(",")}`);
  if (!rows.length) throw new Error("CSV не содержит студентов");
  const seen = new Set();
  return rows.map((values, i) => {
    const fail = message => { throw new Error(`Строка ${i + 2}: ${message}`); };
    if (values.length !== COLUMNS.length) fail("неверное число столбцов");
    const s = Object.fromEntries(COLUMNS.map((key, j) => [key, values[j]]));
    for (const key of ["fullName", "dormitory"]) if (!s[key].trim() || s[key].length > 255) fail(`${key}: от 1 до 255 символов`);
    if (!/^[A-Za-z][0-9]{4}$/.test(s.group)) fail("группа должна иметь формат P3320");
    for (const key of ["isuId", "room"]) {
      if (!/^[1-9]\d*$/.test(s[key]) || !Number.isSafeInteger(Number(s[key]))) fail(`${key}: ожидается положительное целое число`);
      s[key] = Number(s[key]);
    }
    if (s.room > 2147483647) fail("слишком большой номер комнаты");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.moveInDate) || !Number.isFinite(Date.parse(s.moveInDate)) || new Date(s.moveInDate).toISOString().slice(0, 10) !== s.moveInDate) fail("некорректная дата YYYY-MM-DD");
    if (!["true", "false"].includes(s.foreigner)) fail("foreigner: только true или false");
    s.foreigner = s.foreigner === "true";
    if (seen.has(s.isuId)) fail(`повтор ИСУ ${s.isuId}`);
    seen.add(s.isuId);
    return s;
  });
}

export function exportCsv(students) {
  // Prefix spreadsheet formulas. This is intentionally visible in round trips.
  const cell = value => {
    let text = String(value ?? "");
    if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + COLUMNS.join(",") + "\r\n" + students.map(s => COLUMNS.map(c => cell(s[c])).join(",")).join("\r\n") + "\r\n";
}
