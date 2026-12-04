// node --test test/shell/measure.test.mjs
// What a card's page measured of itself (src/measure.js): its answer is heard from the card asked
// only, a profile that is not one settles as null, and a question always settles, so Smart layout,
// a page that fits the screen and Edit layout never wait on one card for good.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { measureRequests, profileRows } from "../../src/measure.js";

const opts = { rows: (px) => Math.ceil(px / 50), short: (px) => Math.ceil(px / 50) + 1, step: 50 };
const good = (height) => ({ height, compact: 100, shortPx: 100, lists: [{ items: 4, height: 25 }], parts: [{ part: "chart", keep: 2, height: 100 }] });

test("a profile in px comes out in rows, one entry per width", () => {
  assert.deepEqual(profileRows([good(300), good(200)], [6, 12], opts), [
    { cells: 6, rows: 6, compact: 2, short: 3, lists: [{ items: 4, rowsEach: 0.5 }], parts: [{ part: "chart", keep: 2, rows: 2 }] },
    { cells: 12, rows: 4, compact: 2, short: 3, lists: [{ items: 4, rowsEach: 0.5 }], parts: [{ part: "chart", keep: 2, rows: 2 }] },
  ]);
  // A page with no lists or parts says none.
  assert.deepEqual(profileRows([{ height: 100 }], [6], opts)[0].lists, []);
});

test("what is not a profile is none", () => {
  for (const bad of [null, "x", {}, [good(1)], [good(1), null], [good(1), { height: "1" }], [good(1), { height: 1, lists: {} }],
    [good(1), { height: 1, lists: [{ items: 1 }] }], [good(1), { height: 1, parts: [{ height: 1 }] }], [good(1), { height: NaN }]]) {
    assert.equal(profileRows(bad, [6, 12], opts), null, JSON.stringify(bad));
  }
});

test("only the card asked answers its question; a bad answer or none settles it as null", async () => {
  const q = measureRequests();
  const a = { id: "a" };
  const b = { id: "b" };
  const sent = [];
  const take = (p) => profileRows(p, [6], opts);
  const first = q.ask(a, (seq) => sent.push(seq), take);
  // Another card's page guesses the number: not heard.
  q.heard(b, { seq: sent[0], profile: [good(500)] });
  q.heard(a, { seq: sent[0], profile: [good(100)] });
  assert.equal((await first)[0].rows, 2);
  // An item without its lists, which threw before resolve and left the layout waiting.
  const second = q.ask(a, (seq) => sent.push(seq), take);
  q.heard(a, { seq: sent[1], profile: [{ height: 1, lists: [{}] }] });
  assert.equal(await second, null);
  // A `take` that throws settles too.
  const third = q.ask(a, (seq) => sent.push(seq), () => { throw new Error("boom"); });
  q.heard(a, { seq: sent[2], profile: [] });
  assert.equal(await third, null);
  // No answer at all: null once the time is up.
  assert.equal(await q.ask(a, () => {}, take, 5), null);
});

test("main.js asks through measure.js and hears the answer of the card that sent it", () => {
  const main = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8");
  assert.match(main, /case "measured": return void measures\.heard\(w, m\);/);
  assert.match(main, /return measures\.ask\(w, \(seq\) => post\(w, \{ event: "measure"/);
});
