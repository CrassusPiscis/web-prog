import { parentPort, workerData } from "node:worker_threads";
import { createReadStream } from "node:fs";
import { parse } from "csv-parse";
export const columns = [
  "fullName",
  "group",
  "isuId",
  "dormitory",
  "room",
  "moveInDate",
  "foreigner",
  "notes",
];
if (parentPort) {
  try {
    const rows = [],
      errors = [];
    const seen = new Set();
    let line = 1;
    const parser = createReadStream(workerData.path).pipe(
      parse({
        bom: true,
        columns: (header) => {
          if (
            header.length !== columns.length ||
            header.some((v, i) => v !== columns[i])
          )
            throw Error("Заголовки: " + columns.join(","));
          return header;
        },
        max_record_size: 100000,
      }),
    );
    for await (const row of parser) {
      line++;
      if (rows.length + errors.length >= 20000)
        throw Error("Максимум 20000 записей за импорт");
      const issues = [];
      for (const k of ["fullName", "dormitory"])
        if (!row[k]?.trim() || row[k].length > 255) issues.push(k);
      if (!/^[A-Za-z]\d{4}$/.test(row.group)) issues.push("group");
      if (
        !Number.isSafeInteger(Number(row.isuId)) ||
        Number(row.isuId) <= 0 ||
        seen.has(row.isuId)
      )
        issues.push("isuId");
      if (
        !/^\d+$/.test(row.room) ||
        Number(row.room) < 1 ||
        Number(row.room) > 2147483647
      )
        issues.push("room");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(row.moveInDate) ||
        !Number.isFinite(Date.parse(row.moveInDate)) ||
        new Date(row.moveInDate).toISOString().slice(0, 10) !== row.moveInDate
      )
        issues.push("moveInDate");
      if (!["true", "false"].includes(row.foreigner)) issues.push("foreigner");
      if (issues.length) {
        errors.push({ record: line, fields: issues });
        continue;
      }
      seen.add(row.isuId);
      rows.push({
        ...row,
        fullName: row.fullName.trim(),
        dormitory: row.dormitory.trim(),
        isuId: Number(row.isuId),
        room: Number(row.room),
        foreigner: row.foreigner === "true",
      });
    }
    parentPort.postMessage({ rows, errors, total: line - 1 });
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
}
