// node --test test/shell/actions.test.mjs
// A widget's declared actions in its title row (src/actions.js): a page's host.actions.update
// draws that action's control again in place, without laying the whole row out once per action,
// and lays it out again only when what fits changes (shown or hidden, a control that no longer
// fits, the title bar hidden); a class that does not hide the title bar changes nothing.
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page: elements with children, and a row whose width reads are counted (each
// is a layout the browser is forced to do).
let reads = 0;
let roomy = true;
const node = (tag) => {
  const n = {
    tag, children: [], attrs: {}, parent: null, classes: new Set(), listeners: {}, text: "",
    classList: { contains: (c) => n.classes.has(c), toggle: (c, on) => (on ? n.classes.add(c) : n.classes.delete(c)), add: (c) => n.classes.add(c), remove: (c) => n.classes.delete(c) },
    setAttribute: (k, v) => (n.attrs[k] = v),
    addEventListener: (t, f) => (n.listeners[t] = f),
    append: (...c) => c.forEach((x) => (typeof x === "object" ? ((x.parent = n), n.children.push(x)) : (n.text += x))),
    after: () => {},
    before: () => {},
    remove: () => n.parent && n.parent.children.splice(n.parent.children.indexOf(n), 1),
    replaceChildren: (...c) => ((n.children = []), n.append(...c)),
    replaceWith: (x) => ((n.parent.children[n.parent.children.indexOf(n)] = x), (x.parent = n.parent)),
    querySelector: () => null,
    get scrollWidth() { reads++; return roomy ? 10 : 1000; },
    get clientWidth() { return 100; },
    get offsetWidth() { reads++; return 10; },
  };
  return n;
};
globalThis.document = { createElement: node };
let mutated = null;
globalThis.ResizeObserver = class { observe() {} };
globalThis.MutationObserver = class { constructor(f) { mutated = f; } observe() {} };

const { mountActions } = await import("../../src/actions.js");

function card() {
  const head = node("div");
  const title = node("span");
  const el = node("section");
  head.querySelector = (sel) => (sel === ".t" ? title : null);
  el.querySelector = (sel) => (sel === ".w-head" ? head : null);
  const actions = {
    a: { kind: "button", label: "Inbox" },
    b: { kind: "toggle", label: "Done", icon: "✓" },
    c: { kind: "pager", label: "Page" },
  };
  const w = { el, iframe: node("iframe"), cfg: { actions } };
  const api = mountActions(w, { send() {}, refresh() {}, settings() {} });
  return { w, api };
}

test("an action's update draws its control again in place; the row is laid out again only when it must", () => {
  const { w, api } = card();
  // The first render measures the row once per action.
  reads = 0;
  api.update("a", { badge: 3 });
  api.update("c", { text: "2 / 5" });
  assert.equal(reads, 2, "one width read per update, not one per action of the row");
  // Hidden: what fits changes, so the row is laid out again.
  reads = 0;
  api.update("b", { hidden: true });
  assert.equal(reads, 2, "the two actions still shown");
  // A control that no longer fits lays the row out again.
  reads = 0;
  roomy = false;
  api.update("a", { text: "A much longer label" });
  assert.ok(reads > 1);
  roomy = true;
  // A class of the card that does not hide its title bar (a status, a tap's head-show) changes nothing.
  reads = 0;
  w.el.classes.add("head-show");
  mutated();
  assert.equal(reads, 0);
  w.el.classes.add("head-hover");
  mutated();
  assert.equal(reads, 0, "with the title bar hidden every action is in the ⋯ menu, and nothing is measured");
  w.el.classes.delete("head-hover");
  mutated();
  assert.ok(reads > 0, "shown again: laid out again");
});

test("a reload of glyx.yml that changes no action lays nothing out; a new value, action or title does", () => {
  const { w, api } = card();
  const cfg = (over = {}) => ({ title: "Mail", actions: JSON.parse(JSON.stringify(w.cfg.actions)), ...over });
  api.sync(cfg());
  // The same config again, as main.js reuse() sends at every reload: no width is read.
  reads = 0;
  api.sync(cfg());
  api.sync(cfg());
  assert.equal(reads, 0);
  // What the page set since (host.actions.update) is kept, and is no change either.
  api.update("a", { badge: 2 });
  reads = 0;
  api.sync(cfg());
  assert.equal(reads, 0);
  // A saved value (a toggle bound to an option), another title, an action more: laid out again.
  api.sync(cfg({ actionValues: { b: true } }));
  assert.equal(reads, 3, "a value changed");
  reads = 0;
  api.sync(cfg({ actionValues: { b: true } }));
  assert.equal(reads, 0);
  api.sync(cfg({ actionValues: { b: true }, title: "Mail (work)" }));
  assert.equal(reads, 3, "the title changed");
  reads = 0;
  const more = cfg({ actionValues: { b: true }, title: "Mail (work)" });
  more.actions.d = { kind: "button", label: "New" };
  api.sync(more);
  assert.equal(reads, 4, "an action more");
});

test("a value the user changed that glyx.yml does not have goes back at the next reload", () => {
  const { w, api } = card();
  const cfg = { title: "Mail", actions: w.cfg.actions, actionValues: { b: false } };
  api.sync(cfg);
  // The page picks it (host.actions.choose of a variant-bound toggle would save; here it only shows).
  api.update("b", { value: true });
  reads = 0;
  api.sync(cfg);
  assert.ok(reads > 0, "drawn again with the value of glyx.yml");
});

test("what a page sends for an action is kept plain, so the next reload reads it whatever it was", () => {
  const { w, api } = card();
  const loop = {};
  loop.self = loop;
  // Both survive postMessage; as they were, sync's JSON.stringify threw in the middle of the page's drawing.
  api.update("a", { badge: 10n, text: loop, hidden: "yes" });
  api.update("b", { value: { deep: 1 }, disabled: 0 });
  api.update("c", { text: "x".repeat(5000) });
  assert.doesNotThrow(() => api.sync({ title: "Mail", actions: JSON.parse(JSON.stringify(w.cfg.actions)) }));
});
