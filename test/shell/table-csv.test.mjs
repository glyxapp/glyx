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

/**
 * The table after an import's rows are written as table_write `merge` writes them (upsert): over
 * the row there, the fields a row names, null taking one away; a new row as it is.
 */
const written = (table, rows) => {
  const out = new Map(table.map((r) => [r.id, { ...r }]));
  for (const r of rows) {
    const next = { ...(out.get(r.id) || {}), ...r };
    for (const [k, v] of Object.entries(next)) if (v === null) delete next[k];
    out.set(r.id, next);
  }
  return [...out.values()];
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
  assert.deepEqual(written([rows[0]], back.rows), rows);
  // A row there empties what its file leaves empty; a new row just has no value there.
  assert.equal(back.rows[0].done, null);
  assert.ok(!("date" in back.rows[1]));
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
  assert.deepEqual(written(rows, back.rows), rows);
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

test("csv: a file with fewer columns than the table changes only those columns of the rows there", () => {
  const table = [
    { id: "a", date: "2026-01-05", side: "sell", symbol: "FPT", qty: 100, tags: ["VN30"], note: "kept" },
    { id: "b", symbol: "VNM", qty: 5, note: "also kept" },
  ];
  // Exported, a column taken out in Excel (note), another renamed (qty to Amount, left out as no
  // field), and the prices changed: the rows keep their note and their quantity.
  const csv = "id,date,side,symbol,Amount,done,tags\na,2026-01-05,sell,FPT,999,,VN30\nb,,,VNM,999,true,\n";
  const r = rowsFromCsv(FIELDS, csv, { have: new Set(["a", "b"]) });
  assert.deepEqual(r.problems, [], "qty is required, but these rows have it already");
  assert.deepEqual(r.ignored, ["Amount"]);
  assert.deepEqual([r.added, r.changed], [0, 2]);
  assert.deepEqual(written(table, r.rows), [
    { id: "a", date: "2026-01-05", side: "sell", symbol: "FPT", qty: 100, tags: ["VN30"], note: "kept" },
    { id: "b", symbol: "VNM", qty: 5, done: true, note: "also kept" },
  ]);
  // The same file brings a new row: that one needs what is required, as before.
  const more = rowsFromCsv(FIELDS, `${csv}c,,,HPG,1,,\n`, { have: new Set(["a", "b"]) });
  assert.deepEqual(more.problems, [{ line: 4, message: "Quantity: is required" }]);
  // A column there with its cell emptied empties a field, and a required one cannot be.
  const cleared = rowsFromCsv(FIELDS, "id,symbol,qty,note\na,FPT,1,\nb,,2,x\n", { have: new Set(["a", "b"]) });
  assert.deepEqual(cleared.problems, [{ line: 3, message: "Symbol: is required" }]);
  assert.equal(cleared.rows[0].note, null);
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

test("csv: where ; is between cells the comma is the decimal mark, three digits after it or not", () => {
  // Excel writes such a file where the decimal mark is a comma: 1,125 there is one and an eighth,
  // and was read as eleven hundred and twenty-five.
  const qty = (cell) => rowsFromCsv(FIELDS, `id;symbol;qty\na;GOLD;${cell}\n`).rows[0].qty;
  assert.equal(qty("1,125"), 1.125);
  assert.equal(qty("72,5"), 72.5);
  assert.equal(qty("0,125"), 0.125);
  assert.equal(qty("1.234,125"), 1234.125);
  // Its dot is still the mark of thousands, and more than one comma can only be that.
  assert.equal(qty("95.000"), 95000);
  assert.equal(qty("1,234,567"), 1234567);
  // In a file with commas between cells nothing says which mark is which: as before.
  assert.equal(rowsFromCsv(FIELDS, 'symbol,qty\nFPT,"1,125"\n').rows[0].qty, 1125);
  assert.equal(parseNumber("1,125", false, ","), 1.125);
  assert.equal(parseNumber("1,125"), 1125);
});

test("csv: a text a spreadsheet would run as a formula is written as text, and comes back as it was", () => {
  const rows = [
    { id: "a", symbol: '=HYPERLINK("http://x","a")', qty: -2.5, note: "+84 912 345 678" },
    { id: "b", symbol: "@SUM(1)", qty: 1, tags: ["-x", "y"], note: "'=kept as typed" },
    { id: "c", symbol: "FPT", qty: 3, note: "a = b" },
  ];
  const text = toCsv(FIELDS, rows);
  const cells = parseCsv(text).slice(1);
  assert.equal(cells[0][3], `'=HYPERLINK("http://x","a")`);
  assert.equal(cells[0][7], "'+84 912 345 678");
  assert.equal(cells[1][3], "'@SUM(1)");
  assert.equal(cells[1][6], "'-x;y");
  assert.equal(cells[1][7], "''=kept as typed");
  // A number stays a number, and a text that starts with none of those is as it was.
  assert.equal(cells[0][4], "-2.5");
  assert.equal(cells[2][7], "a = b");
  for (const line of cells) for (const c of line) assert.ok(!/^[=+\-@]/.test(c) || /^-?\d/.test(c), c);
  const back = rowsFromCsv(FIELDS, text, { have: new Set(rows.map((r) => r.id)) });
  assert.deepEqual(back.problems, []);
  assert.deepEqual(written(rows, back.rows), rows);
});
