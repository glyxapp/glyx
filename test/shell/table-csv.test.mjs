// node --test test/shell/table-csv.test.mjs
// A table as CSV and back (src/table-csv.js, docs/data-tables.md §9): quoting, the separator,
// numbers and dates as people write them, columns by name or label, what an import would do.
import test from "node:test";
import assert from "node:assert/strict";
import { toCsv, parseCsv, parseNumber, parseDate, rowsFromCsv } from "../../src/table-csv.js";

const FIELDS = {
  date: { type: "date", label: { en: "Date", vi: "Ngày" } },
  side: { type: "enum", values: ["buy", "sell"], default: "buy", labels: { buy: { en: "Buy", vi: "Mua" }, sell: { en: "Sell", vi: "Bán" } }, label: { en: "Type", vi: "Loại" } },
  symbol: { type: "string", required: true, label: { en: "Symbol", vi: "Mã" } },
  qty: { type: "number", required: true, label: { en: "Quantity", vi: "Số lượng" } },
  done: { type: "boolean" },
  tags: { type: "string[]" },
  note: { type: "string", label: { en: "Note", vi: "Ghi chú" } },
};

test("csv: out with a BOM, quoted where it must be, lists joined by ;, and back again", () => {
  const rows = [
    { id: "a", date: "2026-01-05", side: "buy", symbol: "FPT", qty: 100, tags: ["dài hạn", "VN30"], note: 'Mua "thêm", lần 2' },
    { id: "b", symbol: "VNM", qty: 0.5, done: true, note: "line\nbreak" },
  ];
  const csv = toCsv(FIELDS, rows);
  assert.ok(csv.startsWith("﻿id,date,side,symbol,qty,done,tags,note\r\n"));
  assert.match(csv, /a,2026-01-05,buy,FPT,100,,"dài hạn;VN30","Mua ""thêm"", lần 2"/);
  const back = rowsFromCsv(FIELDS, csv, { have: new Set(["a"]) });
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.rows, rows);
  assert.deepEqual([back.added, back.changed], [1, 1]);
});

test("csv: a semicolon file from Excel, headers by label in Vietnamese, Vietnamese numbers and dates", () => {
  const csv = "Ngày;Loại;Mã;Số lượng;Ghi chú\r\n15/11/2026;Bán;HPG;1.234,5;\r\n2026-11-20;mua;SSI;95.000;ok\r\n\r\n";
  let n = 0;
  const r = rowsFromCsv(FIELDS, csv, { newId: () => `n${++n}`, lang: "vi" });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.rows, [
    { id: "n1", date: "2026-11-15", side: "sell", symbol: "HPG", qty: 1234.5 },
    { id: "n2", date: "2026-11-20", side: "buy", symbol: "SSI", qty: 95000, note: "ok" },
  ]);
  assert.equal(r.added, 2);
});

test("csv: a table exported and imported again is the table it was, numbers with three decimals and tiny or huge ones too", () => {
  const rows = [
    { id: "a", symbol: "FPT", qty: 1.125 },
    { id: "b", symbol: "VNM", qty: 12.345 },
    { id: "c", symbol: "HPG", qty: 95000 },
    { id: "d", symbol: "SSI", qty: 1e-7 },
    { id: "e", symbol: "MWG", qty: 1e21 },
    { id: "f", symbol: "VIC", qty: -2.5 },
  ];
  const back = rowsFromCsv(FIELDS, toCsv(FIELDS, rows), { have: new Set(rows.map((r) => r.id)) });
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.rows, rows);
  // Read so only in a file of that form (cells between commas, the id first). Typed by hand with
  // no id, or saved by Excel where the decimal mark is a comma, 95.000 is ninety-five thousand.
  assert.equal(rowsFromCsv(FIELDS, "symbol,qty\nFPT,95.000\n").rows[0].qty, 95000);
  assert.equal(rowsFromCsv(FIELDS, "id;symbol;qty\na;FPT;95.000\n").rows[0].qty, 95000);
  // What the export never writes is still read as people write it there.
  assert.equal(rowsFromCsv(FIELDS, 'id,symbol,qty\na,FPT,"1,234.5"\n').rows[0].qty, 1234.5);
  assert.equal(parseNumber("1.125", true), 1.125);
  assert.equal(parseNumber("1.125"), 1125);
  assert.equal(parseNumber("1e-7"), null);
});

test("csv: what is wrong is said by line, and an unknown column is left out", () => {
  const csv = "symbol,qty,date,colour\nFPT,abc,2026-02-30,red\n,5,,\nVNM,1,,blue\n";
  const r = rowsFromCsv(FIELDS, csv);
  assert.deepEqual(r.ignored, ["colour"]);
  assert.deepEqual(r.problems, [
    { line: 2, message: 'Quantity: "abc" is not a number' },
    { line: 2, message: 'Date: "2026-02-30" is not a date (YYYY-MM-DD or DD/MM/YYYY)' },
    { line: 3, message: "Symbol: is required" },
  ]);
  assert.equal(rowsFromCsv(FIELDS, "foo,bar\n1,2\n").problems[0].line, 1);
  assert.equal(rowsFromCsv(FIELDS, "").problems.length, 1);
  assert.equal(rowsFromCsv(FIELDS, "id,symbol,qty\nx,A,1\nx,B,2\n").problems[0].message, 'id "x" is twice in the file');
});

test("csv: numbers and dates as people write them", () => {
  const cases = [["1.234,5", 1234.5], ["1,234.5", 1234.5], ["95.000", 95000], ["1,234,567", 1234567], ["0,5", 0.5], ["0.125", 0.125], ["1.5", 1.5], ["12,75", 12.75], ["-3", -3], ["−2,5", -2.5], ["1 234", 1234], ["", null], ["1.2.3,4", 123.4], ["abc", null], ["1.2.3", 123]];
  for (const [s, want] of cases) assert.equal(parseNumber(s), want, s);
  assert.equal(parseDate("5/1/26"), "2026-01-05");
  assert.equal(parseDate("2026-1-5"), "2026-01-05");
  assert.equal(parseDate("31/02/2026"), null);
  assert.deepEqual(parseCsv('a,"b,c"\n"d ""e"""\n'), [["a", "b,c"], ['d "e"']]);
});
