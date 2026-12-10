// node --test test/sdk/fit-lists.test.mjs
// glyx-sdk.js fitLists: a fixed widget's lists (data-fit) drop items from their end until the
// page fits, the last list first, each keeping one. The function runs here as the SDK has it,
// over a page whose height is the sum of what shows; a layout is a read of the body's box.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const SOURCE = SDK.match(/  const overflows = \(\) =>[\s\S]*?\n  function fitLists\(\) \{[\s\S]*?\n  \}\r?\n/)?.[0];

/** A page of `lists` (item heights per list) over `other` px of other content, in a frame `frame` px tall. */
function page(lists, other, frame, fixed = true) {
  const item = (px) => {
    const attrs = new Set();
    return {
      px,
      attrs,
      toggleAttribute: (name, on) => (on ? attrs.add(name) : attrs.delete(name)),
      // What the SDK itself hid (data-cut) is not what the plugin hid (`gone`).
      dataset: new Proxy({}, { deleteProperty: (_, k) => (attrs.delete(`data-${k}`), (dirty = true)), set: (_, k) => (attrs.add(`data-${k}`), (dirty = true)) }),
    };
  };
  let dirty = true;
  const els = lists.map((heights) => ({ children: heights.map((px) => (px === null ? { ...item(0), gone: true } : item(px))) }));
  let layouts = 0;
  const height = () => other + els.flatMap((l) => l.children).filter((c) => !c.gone && !c.attrs.has("data-cut")).reduce((n, c) => n + c.px, 0);
  for (const l of els) for (const c of l.children) {
    const toggle = c.toggleAttribute;
    c.toggleAttribute = (...a) => ((dirty = true), toggle(...a));
  }
  const document = {
    querySelectorAll: () => els,
    // A read after a write lays the page out again; a read after a read does not.
    body: { getBoundingClientRect: () => ((layouts += dirty ? 1 : 0), (dirty = false), { bottom: height() }) },
  };
  const getComputedStyle = (c) => ({ display: c.gone || c.attrs.has("data-cut") ? "none" : "block" });
  // `innerHeight` is read through `with`, so the frame can grow between two fits.
  const scope = { innerHeight: frame };
  const { fitLists } = new Function("document", "context", "scope", "getComputedStyle", `with (scope) { ${SOURCE}; return { fitLists }; }`)(document, { fixed }, scope, getComputedStyle);
  return { fitLists, grow: (px) => ((scope.innerHeight = px), (dirty = true)), kept: () => els.map((l) => l.children.filter((c) => !c.gone && !c.attrs.has("data-cut")).length), layouts: () => layouts, height };
}

/** What cutting one item at a time gives: the result fitLists must keep. */
function oneByOne(lists, other, frame) {
  const kept = lists.map((l) => l.filter((px) => px !== null));
  const height = () => other + kept.flat().reduce((n, px) => n + px, 0);
  for (let i = kept.length - 1; i >= 0 && height() > frame + 0.5; i--) while (kept[i].length > 1 && height() > frame + 0.5) kept[i].pop();
  return kept.map((l) => l.length);
}

test("the SDK's fitLists is found", () => assert.ok(SOURCE, "const overflows … function fitLists() in glyx-sdk.js"));

test("a list drops just the items that do not fit, and keeps one", () => {
  const p = page([[20, 20, 20, 20, 20]], 30, 100);
  p.fitLists();
  assert.deepEqual(p.kept(), [3]);
  const tight = page([[50, 50, 50]], 80, 100);
  tight.fitLists();
  assert.deepEqual(tight.kept(), [1], "never the last one, though the page still overflows");
  const roomy = page([[20, 20]], 0, 100);
  roomy.fitLists();
  assert.deepEqual(roomy.kept(), [2]);
});

test("the last list gives first; a widget that fits its content keeps every item", () => {
  const p = page([[20, 20, 20], [20, 20, 20]], 0, 70);
  p.fitLists();
  assert.deepEqual(p.kept(), [2, 1]);
  const auto = page([[20, 20, 20, 20, 20, 20]], 0, 50, false);
  auto.fitLists();
  assert.deepEqual(auto.kept(), [6]);
});

test("items cut before come back when there is room again", () => {
  const p = page([[20, 20, 20, 20]], 0, 40);
  p.fitLists();
  assert.deepEqual(p.kept(), [2]);
  // Its frame grew (the card was made taller): fitLists starts from every item again.
  p.grow(70);
  p.fitLists();
  assert.deepEqual(p.kept(), [3]);
});

test("the same result as cutting one by one, on pages of every shape", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let run = 0; run < 400; run++) {
    const lists = Array.from({ length: 1 + rnd(3) }, () => Array.from({ length: rnd(40) }, () => (rnd(9) === 0 ? null : 8 + rnd(30))));
    const [other, frame] = [rnd(120), 40 + rnd(900)];
    const p = page(lists, other, frame);
    p.fitLists();
    assert.deepEqual(p.kept(), oneByOne(lists, other, frame), JSON.stringify({ lists, other, frame }));
  }
});

test("a long list is fitted in a few layouts, not one per item", () => {
  const p = page([Array.from({ length: 200 }, () => 20)], 0, 100);
  p.fitLists();
  assert.deepEqual(p.kept(), [5]);
  // One to see that it overflows, then log2(200) tries (8) and the last one checked.
  assert.ok(p.layouts() <= 11, `${p.layouts()} layouts for 200 items`);
});

// fitPage's step 3 around fitLists: squeezed first (each step here 5 px off the rest of the page),
// lists cut after; run as the SDK has it, its other steps idle (no size class, no part to drop).
const FIT_PAGE = SDK.match(/\n  function fitPage\(\) \{[\s\S]*?\n  \}\r?\n/)?.[0];
function card(heights, other, frame) {
  const items = heights.map((px) => ({ px, dataset: {} }));
  for (const it of items) it.toggleAttribute = (name, on) => (on ? (it.dataset.cut = "") : delete it.dataset.cut);
  const list = { children: items };
  const attrs = {};
  const root = { dataset: attrs, hasAttribute: (n) => n === "data-squeeze" && "squeeze" in attrs, removeAttribute: () => delete attrs.squeeze, toggleAttribute: () => {} };
  const height = () => other - 5 * Number(attrs.squeeze || 0) + items.filter((i) => !("cut" in i.dataset)).reduce((n, i) => n + i.px, 0);
  const document = {
    documentElement: root,
    body: { getBoundingClientRect: () => ({ bottom: height() }) },
    querySelectorAll: (sel) => (sel === "[data-fit]" ? [list] : sel === "[data-fit]>*" ? items : []),
  };
  const scope = { innerHeight: frame };
  const stubs = "let fitting = false; const sizeClass = () => null, shows = () => true, glances = new Map(), drawGlance = () => {}, ROLE_KEEP = {}, auditSoon = () => {};";
  const getComputedStyle = (c) => ({ display: "cut" in (c.dataset || {}) ? "none" : "block" });
  const { fitPage } = new Function("document", "context", "scope", "getComputedStyle", `with (scope) { ${stubs} ${SOURCE} ${FIT_PAGE}; return { fitPage }; }`)(document, { fixed: true }, scope, getComputedStyle);
  return { fitPage, grow: (px) => (scope.innerHeight = px), kept: () => items.filter((i) => !("cut" in i.dataset)).length, squeeze: () => attrs.squeeze };
}

test("the SDK's fitPage is found", () => assert.ok(FIT_PAGE, "function fitPage() in glyx-sdk.js"));

test("a card a few px short is squeezed and keeps every item", () => {
  const p = card([20, 20, 20, 20], 30, 102);
  p.fitPage();
  assert.deepEqual([p.kept(), p.squeeze()], [4, "2"]);
});

test("items cut at one fit come back at the next once the card grew, squeezed or not", () => {
  const p = card([20, 20, 20, 20], 30, 60);
  p.fitPage();
  assert.deepEqual([p.kept(), p.squeeze()], [2, "2"]);
  p.fitPage();
  assert.deepEqual([p.kept(), p.squeeze()], [2, "2"], "the same at the same size");
  p.grow(200);
  p.fitPage();
  assert.deepEqual([p.kept(), p.squeeze()], [4, undefined]);
});
