// node --test test/shell/card-bars.test.mjs
// A card with nothing to show yet (src/card-bars.js): its bars come only once it has stayed empty
// for a moment, so a quick load does not flash them; they go as soon as it shows something, and
// a plugin that draws its own frame while it loads never gets them.
import test from "node:test";
import assert from "node:assert/strict";
import { BARS_AFTER, OWN_FRAME, waitBars } from "../../src/card-bars.js";

/** A card element enough for waitBars: attributes, and a box for its bars. */
function card(plugin = "glyx.weather") {
  const attrs = new Map([["data-plugin", plugin]]);
  const box = { firstChild: null, n: 0, append(...xs) { this.n += xs.length; this.firstChild = xs[0]; } };
  return {
    box,
    ownerDocument: { createElement: (tag) => ({ tag }) },
    getAttribute: (k) => attrs.get(k) ?? null,
    hasAttribute: (k) => attrs.has(k),
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    querySelector: (sel) => (sel === ":scope > .w-skel" ? box : null),
  };
}

/** A clock run by hand. */
function clock() {
  let now = 0;
  let id = 0;
  const due = new Map();
  return {
    setTimeout: (fn, ms) => (due.set(++id, [now + ms, fn]), id),
    clearTimeout: (i) => due.delete(i),
    tick(ms) {
      now += ms;
      for (const [i, [at, fn]] of [...due]) if (at <= now) (due.delete(i), fn());
    },
    pending: () => due.size,
  };
}

test("the bars show once a card has stayed empty for a moment, and are made then", () => {
  const c = card();
  const t = clock();
  waitBars(c, true, { clock: t });
  t.tick(BARS_AFTER - 1);
  assert.equal(c.hasAttribute("data-skel"), false);
  assert.equal(c.box.n, 0, "no bars made for a card that may load at once");
  t.tick(1);
  assert.equal(c.hasAttribute("data-skel"), true);
  assert.ok(c.box.n >= 30, "enough bars for a card 16 rows tall");
});

test("a card that shows something before then never flashes them", () => {
  const c = card();
  const t = clock();
  waitBars(c, true, { clock: t });
  t.tick(120);
  waitBars(c, false, { clock: t });
  t.tick(1000);
  assert.equal(c.hasAttribute("data-skel"), false);
  assert.equal(t.pending(), 0);
});

test("saying empty again does not start the wait over, and data takes the bars away at once", () => {
  const c = card();
  const t = clock();
  waitBars(c, true, { clock: t });
  t.tick(200);
  waitBars(c, true, { clock: t }); // its page's own "loading" after the host's
  t.tick(100);
  assert.equal(c.hasAttribute("data-skel"), true);
  waitBars(c, false, { clock: t });
  assert.equal(c.hasAttribute("data-skel"), false);
});

test("a plugin that draws its own frame while it loads gets no bars", () => {
  for (const plugin of OWN_FRAME) {
    const c = card(plugin);
    const t = clock();
    waitBars(c, true, { clock: t });
    t.tick(BARS_AFTER * 10);
    assert.equal(c.hasAttribute("data-skel"), false, plugin);
  }
});
