// node --test test/shell/smart-layout.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { smartLayout, report, fitOf, rowsOf } from "../../src/smart-layout.js";

// The Home page of docs/ui/free-grid.html: what each widget shows at a width.
const block = (full, parts = () => []) => (w) => ({ full: full(w), parts: parts(w), list: null });
const list = (head, items, per) => (w) => ({ full: head + Math.ceil(items * per(w) - 1e-9), parts: [], list: { items, per: per(w) } });
const DEFS = {
  "Clock": [3, 6, 8, block((w) => (w >= 8 ? 5 : 6), () => [{ name: "week bar", keep: 2, rows: 1 }])],
  "Timer": [3, 6, 10, block((w) => (w >= 8 ? 4 : 5), () => [{ name: "presets", keep: 2, rows: 1 }])],
  "Focus": [3, 6, 10, block((w) => (w >= 8 ? 4 : 5), () => [{ name: "presets", keep: 2, rows: 1 }])],
  "Lịch âm": [2, 6, 10, block((w) => (w >= 8 ? 7 : 8), () => [{ name: "can chi", keep: 4, rows: 3 }])],
  "Tech news": [1, 8, 16, list(1, 13, (w) => (w >= 12 ? 0.85 : w >= 8 ? 1.15 : 1.6))],
  "System": [2, 6, 8, block(() => 4, () => [{ name: "disks", keep: 3, rows: 1 }])],
  "Services": [1, 6, 10, list(1, 4, () => 0.75)],
  "Weather": [2, 6, 16, block((w) => (w >= 12 ? 8 : w >= 8 ? 10 : 12), (w) => [{ name: "details", keep: 4, rows: 2 }, { name: "hourly", keep: 5, rows: w >= 12 ? 2 : 3 }])],
  "Claude usage": [2, 6, 12, block((w) => (w >= 12 ? 3 : 6), (w) => (w >= 12 ? [] : [{ name: "today", keep: 2, rows: 2 }]))],
  "ChatGPT usage": [2, 6, 12, block((w) => (w >= 12 ? 3 : 6), (w) => (w >= 12 ? [] : [{ name: "today", keep: 2, rows: 2 }]))],
  "Markets": [1, 6, 12, list(1, 7, (w) => (w >= 8 ? 0.75 : 0.9))],
  "Calendar": [3, 6, 10, block(() => 8)],
};
const START = {
  "Clock": [0, 0, 6, 6], "Tech news": [6, 0, 12, 12], "Claude usage": [18, 0, 6, 4], "ChatGPT usage": [18, 4, 6, 4],
  "Timer": [0, 6, 6, 5], "Focus": [0, 11, 6, 5], "Markets": [18, 8, 6, 8], "System": [6, 12, 6, 4], "Services": [12, 12, 6, 4],
  "Lịch âm": [0, 16, 6, 8], "Weather": [6, 16, 12, 8], "Calendar": [18, 16, 6, 8],
};
const home = () => Object.entries(START).map(([id, [x, y, w, h]]) => {
  const [p, minW, fillW, profile] = DEFS[id];
  return { id, x, y, w, h, fixed: false, p, minW, maxW: 24, fillW, prefW: w, profile };
});
const apply = (items, placed) => items.map((it, i) => ({ ...it, ...placed[i] }));

/** No overlaps, all on the page; without `gaps`, no empty cell either. */
function checkTiles(placed, rows, gaps = false) {
  const grid = Array.from({ length: rows }, () => Array(24).fill(null));
  for (const p of placed) {
    assert.ok(p.x >= 0 && p.x + p.w <= 24 && p.y >= 0 && p.y + p.h <= rows, `${p.id} is on the page`);
    for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) {
      assert.equal(grid[y][x], null, `${p.id} overlaps ${grid[y][x]}`);
      grid[y][x] = p.id;
    }
  }
  if (!gaps) assert.ok(grid.every((r) => r.every((c) => c !== null)), "no holes");
}

test("Home keeps its designed layout, 24 rows, hiding only small things", async () => {
  const items = home();
  const placed = await smartLayout(items);
  checkTiles(placed, 24);
  assert.equal(rowsOf(placed), 24);
  for (const p of placed) assert.deepEqual([p.x, p.y, p.w, p.h], START[p.id], p.id);
  const r = report(items, placed);
  assert.equal(r.cut, 0);
  for (const it of items) {
    const p = placed.find((q) => q.id === it.id), f = fitOf(it, p.w, p.h);
    assert.ok(f.loss - f.small < 1e-9, `${it.id} loses only small things`);
  }
});

test("Smart layout twice changes nothing", async () => {
  const items = home();
  const once = apply(items, await smartLayout(items));
  const twice = await smartLayout(once);
  assert.deepEqual(twice.map((p) => [p.x, p.y, p.w, p.h]), once.map((p) => [p.x, p.y, p.w, p.h]));
});

test("Resizing one widget moves at most its neighbours and keeps the page's height", async () => {
  // A smaller widget may leave its column ending early rather than move or stretch others.
  for (const [id, w, h, others] of [["Markets", 6, 4, ["ChatGPT usage", "Calendar"]], ["Clock", 6, 8, ["Timer", "Focus"]], ["Tech news", 12, 8, ["System", "Services"]]]) {
    const items = home().map((it) => (it.id === id ? { ...it, w, h, fixed: true } : it));
    const placed = await smartLayout(items, { change: true });
    checkTiles(placed, 24, true);
    assert.equal(rowsOf(placed), 24, `resizing ${id} keeps the page's height`);
    const me = placed.find((p) => p.id === id);
    assert.deepEqual([me.w, me.h], [w, h], `${id} keeps the size it was given`);
    const moved = placed.filter((p) => p.id !== id && String([p.x, p.y, p.w, p.h]) !== String(START[p.id])).map((p) => p.id);
    assert.ok(moved.every((m) => others.includes(m)), `resizing ${id} moved ${moved}`);
  }
});

test("Fixed heights that do not add up leave a column short instead of stretching a widget", async () => {
  const items = home().map((it) => (["Clock", "Lịch âm"].includes(it.id) ? { ...it, fixed: true } : it.id === "Tech news" ? { ...it, h: 16, fixed: true } : it));
  const placed = await smartLayout(items);
  checkTiles(placed, rowsOf(placed), true);
  for (const p of placed) {
    const it = items.find((i) => i.id === p.id);
    if (!it.fixed) assert.ok(p.h <= Math.ceil(it.profile(p.w).full) + 2, `${p.id} is ${p.h} rows for ${it.profile(p.w).full} rows of content`);
  }
});

test("A page that fits the screen cuts no content off and keeps the clock and calendar whole", async () => {
  const items = home();
  const placed = await smartLayout(items, { rows: 16 });
  checkTiles(placed, 16);
  assert.equal(report(items, placed).cut, 0);
  for (const id of ["Calendar", "Timer", "Focus"]) {
    const p = placed.find((q) => q.id === id), it = items.find((q) => q.id === id);
    assert.equal(fitOf(it, p.w, p.h).loss, 0, `${id} shows all of it`);
  }
});

test("Fixed widgets keep their size when they can", async () => {
  const items = home().map((it) => (it.id === "Weather" ? { ...it, w: 6, h: 12, fixed: true } : it));
  const placed = await smartLayout(items);
  const wx = placed.find((p) => p.id === "Weather");
  assert.deepEqual([wx.w, wx.h], [6, 12]);
  checkTiles(placed, rowsOf(placed));
});

test("A card too low for its short layout is given its one-line rows, not one more", async () => {
  // A day sheet whose short layout (3 rows of content) starts at 4 rows, between fixed cards
  // that leave it 3 rows of a 17-row page: there it would show its one line over an empty row,
  // so it takes 2 and the column ends a row short.
  const sheet = (w) => ({ full: 5, parts: [{ name: "its short layout", keep: 1, rows: 2 }], list: null, short: 4 });
  assert.deepEqual([fitOf({ profile: sheet }, 6, 3).need, fitOf({ profile: sheet }, 6, 3).empty], [2, 1]);
  const items = [
    { id: "Timer", x: 0, y: 0, w: 6, h: 2, fixed: true, p: 3, minW: 6, maxW: 24, fillW: 6, prefW: 6, profile: block(() => 2) },
    { id: "Lịch âm", x: 0, y: 2, w: 6, h: 3, fixed: false, p: 3, minW: 6, maxW: 6, fillW: 6, prefW: 6, profile: sheet },
    { id: "Tech news", x: 0, y: 5, w: 6, h: 12, fixed: true, p: 1, minW: 6, maxW: 24, fillW: 6, prefW: 6, profile: block(() => 12) },
    { id: "The rest", x: 6, y: 0, w: 18, h: 17, fixed: true, p: 2, minW: 6, maxW: 24, fillW: 18, prefW: 18, profile: block(() => 17) },
  ];
  const placed = await smartLayout(items, { rows: 17 });
  assert.equal(placed.find((p) => p.id === "Lịch âm").h, 2);
});

test("A fixed size outside the plugin's limits goes back within them", async () => {
  // Tech news as a grid of cards (6 cells at the least) saved fixed at 3: it is laid out at 6,
  // and the widget beside it gives way.
  const items = [
    { id: "Tech news", x: 0, y: 0, w: 3, h: 16, fixed: true, p: 1, minW: 6, maxW: 24, fillW: 12, prefW: 12, profile: block(() => 16) },
    { id: "The rest", x: 3, y: 0, w: 21, h: 16, fixed: true, p: 2, minW: 6, maxW: 24, fillW: 21, prefW: 21, profile: block(() => 16) },
  ];
  const placed = await smartLayout(items, { rows: 16 });
  assert.equal(placed.find((p) => p.id === "Tech news").w, 6);
});

test("A fixed widget that must give way takes one of its own sizes", async () => {
  // Vocabulary fixed 6×8 over a 6×12 list in a 16-row page: it goes to 6×4, not 3×8.
  const items = [
    { id: "Vocabulary", x: 0, y: 0, w: 6, h: 8, fixed: true, p: 2, minW: 3, maxW: 12, fillW: 6, prefW: 6, shapes: [[3, 2], [3, 4], [6, 4], [6, 8]], profile: block(() => 8) },
    { id: "Tech news", x: 0, y: 8, w: 6, h: 12, fixed: true, p: 1, minW: 6, maxW: 24, fillW: 6, prefW: 6, shapes: [[6, 12]], profile: block(() => 12) },
    { id: "The rest", x: 6, y: 0, w: 18, h: 16, fixed: true, p: 2, minW: 6, maxW: 24, fillW: 18, prefW: 18, profile: block(() => 16) },
  ];
  const placed = await smartLayout(items, { rows: 16 });
  const v = placed.find((p) => p.id === "Vocabulary");
  assert.deepEqual([v.w, v.h], [6, 4]);
});

test("A widget that fits its content takes one of its sizes, not one in between", async () => {
  // Six rows left over a fixed list: a timer with layouts 4 and 8 rows tall takes 4 (losing its
  // presets row) rather than 6, which would show the 4-row layout over an empty band.
  const items = [
    { id: "Timer", x: 0, y: 0, w: 6, h: 6, fixed: false, p: 2, minW: 6, maxW: 6, fillW: 6, prefW: 6, shapes: [[6, 4], [6, 8]], profile: block(() => 5, () => [{ name: "presets", keep: 2, rows: 1 }]) },
    { id: "Tech news", x: 0, y: 6, w: 6, h: 10, fixed: true, p: 1, minW: 6, maxW: 24, fillW: 6, prefW: 6, profile: block(() => 10) },
    { id: "The rest", x: 6, y: 0, w: 18, h: 16, fixed: true, p: 2, minW: 6, maxW: 24, fillW: 18, prefW: 18, profile: block(() => 16) },
  ];
  const placed = await smartLayout(items, { rows: 16 });
  assert.equal(placed.find((p) => p.id === "Timer").h, 4);
});

test("A narrow fixed widget dropped under a wider one stays there, the one below moves down", async () => {
  // ChatGPT 3×2 (paired with Markets 3×2 at the top right) dropped on System in the column of
  // Clock 6×2, Vocabulary 6×8 and System 6×4: it goes there, System moves down two rows, the
  // cells beside it stay empty, and Markets stays where it was.
  const fix = (id, x, y, w, h) => ({ id, x, y, w, h, fixed: true, p: 2, minW: 3, maxW: 24, fillW: w, prefW: w, profile: block(() => h) });
  const items = [
    fix("Left", 0, 0, 12, 16),
    fix("Clock", 12, 0, 6, 2), fix("Vocabulary", 12, 2, 6, 8), fix("ChatGPT", 12, 9.5, 3, 2), fix("System", 12, 10, 6, 4),
    fix("Markets", 21, 0, 3, 2), fix("Right", 18, 2, 6, 14),
  ];
  const placed = await smartLayout(items, { rows: 16, change: true });
  const at = (id) => placed.find((p) => p.id === id);
  assert.deepEqual([at("ChatGPT").x, at("ChatGPT").y, at("ChatGPT").w], [12, 10, 3]);
  assert.deepEqual([at("System").x, at("System").y, at("System").w, at("System").h], [12, 12, 6, 4]);
  assert.deepEqual([at("Markets").x, at("Markets").y, at("Markets").w], [21, 0, 3]);
  for (const id of ["Left", "Clock", "Vocabulary", "Right"]) assert.deepEqual([at(id).x, at(id).y], [items.find((i) => i.id === id).x, items.find((i) => i.id === id).y], id);
});

test("Resizing a widget keeps the columns under a widget that spans two of them", async () => {
  // The Home page of a user: Tech news spans the first two columns at the foot, so they are one
  // band. Read row by row, that band went Clock, System, Claude…, and ChatGPT made taller sent
  // System into the first column and Claude into the second.
  const auto = (id, x, y, w, h) => ({ id, x, y, w, h, fixed: false, p: 2, minW: Math.min(w, 6), maxW: 24, fillW: w, prefW: w, profile: block(() => h) });
  const items = [
    auto("Clock", 0, 0, 6, 2), auto("Claude", 0, 2, 6, 9), auto("Timer", 0, 11, 6, 2),
    auto("System", 6, 0, 6, 9), auto("Focus", 6, 9, 6, 4),
    { ...auto("Tech news", 0, 13, 12, 4), p: 1 },
    auto("Lịch âm", 12, 0, 6, 4), auto("Typing", 12, 4, 6, 9), { ...auto("ChatGPT", 12, 13, 6, 6), fixed: true },
    auto("Vocabulary", 18, 0, 6, 4), auto("VN-Index", 18, 4, 3, 2), auto("AI", 21, 4, 3, 2), auto("Calendar", 18, 6, 6, 9), auto("Weather", 18, 15, 6, 2),
  ];
  const placed = await smartLayout(items, { rows: 17, change: true });
  const at = (id) => placed.find((p) => p.id === id);
  assert.equal(at("Claude").x, 0, "Claude stays in the first column");
  assert.equal(at("System").x, 6, "System stays in the second column");
  assert.ok(at("Clock").y < at("Claude").y && at("Claude").y < at("Timer").y, "the first column keeps its order");
});

test("A widget made taller on a page that fits the screen changes only its own band of columns", async () => {
  // A user's Home, every widget fixed. ChatGPT two rows taller overflowed its column, and the
  // whole page was laid out again: Lịch âm went into another column, System down, the timers
  // across. Its column alone may give way, and in it only what is under or right of ChatGPT:
  // Lịch âm and Typing, above it, keep their size (Typing used to shrink to 4 rows). Nothing
  // else can give way, so ChatGPT goes past the screen and the rest of the page stays.
  const fix = (id, x, y, w, h, shapes) => ({ id, x, y, w, h, fixed: true, p: 2, minW: 3, maxW: 24, fillW: w, prefW: w, shapes, profile: block(() => h) });
  const items = [
    fix("Clock", 0, 0, 6, 2), fix("Claude", 0, 2, 6, 8), fix("Pomodoro", 0, 10, 6, 2),
    fix("System", 6, 0, 6, 8), fix("Timer", 6, 8, 6, 2), fix("Tech news", 0, 12, 12, 4),
    fix("Lịch âm", 12, 0, 6, 4), fix("Typing", 12, 4, 6, 8, [[6, 2], [6, 4], [6, 8]]), fix("ChatGPT", 12, 12, 6, 6),
    fix("Vocabulary", 18, 0, 6, 4), fix("Markets", 18, 4, 3, 2), fix("AI", 21, 4, 3, 2), fix("Calendar", 18, 6, 6, 8), fix("Weather", 18, 14, 6, 2),
  ];
  const placed = await smartLayout(items, { rows: 16, change: true, changed: "ChatGPT" });
  checkTiles(placed, 18, true);
  const at = (id) => placed.find((p) => p.id === id);
  assert.deepEqual([at("ChatGPT").x, at("ChatGPT").y, at("ChatGPT").w, at("ChatGPT").h], [12, 12, 6, 6]);
  for (const it of items.filter((i) => i.id !== "ChatGPT")) assert.deepEqual([at(it.id).x, at(it.id).y, at(it.id).w, at(it.id).h], [it.x, it.y, it.w, it.h], it.id);
});

test("Resizing a widget on a page that fits the screen never resizes the ones above it or left of it", async () => {
  // The TV at the top right made taller: the column under it gives way, the clock and the
  // usage cards at the left and above it keep their rows.
  const auto = (id, x, y, w, h, full) => ({ id, x, y, w, h, fixed: false, p: 2, minW: 6, maxW: 24, fillW: w, prefW: w, profile: block(() => full) });
  const items = [
    auto("Clock", 0, 0, 6, 8, 6), auto("Claude", 0, 8, 6, 8, 6),
    auto("ChatGPT", 6, 0, 6, 8, 6), auto("Typing", 6, 8, 6, 8, 6),
    { ...auto("TV", 12, 0, 12, 8, 8), fixed: true, h: 12 }, auto("News", 12, 8, 12, 8, 4),
  ];
  const placed = await smartLayout(items, { rows: 16, change: true, changed: "TV" });
  checkTiles(placed, 16, true);
  const at = (id) => placed.find((p) => p.id === id);
  for (const id of ["Clock", "Claude", "ChatGPT", "Typing"]) {
    const it = items.find((i) => i.id === id);
    assert.deepEqual([at(id).w, at(id).h], [it.w, it.h], id);
  }
  assert.deepEqual([at("TV").w, at("TV").h], [12, 12]);
  assert.deepEqual([at("News").x, at("News").y, at("News").h], [12, 12, 4]);
});

test("A widget made taller on a page that fits the screen pushes the ones under it while the page fits", async () => {
  const fix = (id, x, y, w, h) => ({ id, x, y, w, h, fixed: true, p: 2, minW: 3, maxW: 24, fillW: w, prefW: w, profile: block(() => h) });
  const items = [fix("Left", 0, 0, 12, 16), fix("A", 12, 0, 12, 6), fix("B", 12, 4, 12, 4)];
  const placed = await smartLayout(items, { rows: 16, change: true, changed: "A" });
  assert.deepEqual(placed.map((p) => [p.x, p.y, p.w, p.h]), [[0, 0, 12, 16], [12, 0, 12, 6], [12, 6, 12, 4]]);
});
