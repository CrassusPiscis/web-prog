import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, exportCsv, COLUMNS } from "../src/csv.js";
const student = { fullName: 'Иван, "Петров"', group: "P3320", isuId: 12345, dormitory: "№ 2", room: 15,
  moveInDate: "2026-11-30", foreigner: false, notes: "Первая строка\nВторая строка" };
test("CSV round trip: Cyrillic, quotes, comma, multiline, BOM", () => {
  assert.deepEqual(parseCsv(exportCsv([student])), [student]);
});
test("reject duplicate ISU and malformed headers/quotes/dates/booleans", () => {
  assert.throws(() => parseCsv(exportCsv([student, student])), /повтор ИСУ/);
  assert.throws(() => parseCsv('name\nИван'), /заголовок/);
  assert.throws(() => parseCsv(COLUMNS.join(",") + '\n"abc'), /Незакрытая/);
  assert.throws(() => parseCsv(exportCsv([{ ...student, moveInDate: "2026-02-30" }])), /дата/);
  assert.throws(() => parseCsv(exportCsv([{ ...student, foreigner: "yes" }])), /true или false/);
  assert.throws(() => parseCsv(exportCsv([{ ...student, isuId: "9007199254740993" }])), /целое/);
});
test("formula escaping and bounded import", () => {
  assert.equal(parseCsv(exportCsv([{ ...student, notes: "=1+1" }]))[0].notes, "'=1+1");
  assert.throws(() => parseCsv("x".repeat(1048577)), /1 МиБ/);
});
