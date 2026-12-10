// node --test test/shell/panel.test.mjs
// A widget's panel (panel.js): a write the host refused from the panel is rolled back there by the
// SDK, and the panel's error line says why, as a card's does (docs/widget-data.md §4.4.1, §5.3.7).
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for panel.js: elements that keep their attributes and children.
const listeners = {};
const node = (tag) => {
  const n = {
    tag, children: [], dataset: {}, attrs: {}, hidden: false, textContent: "", contentWindow: tag === "iframe" ? {} : null,
    setAttribute(k, v) {
      if (k === "hidden") n.hidden = true;
      else n.attrs[k] = v;
    },
    toggleAttribute() {},
    addEventListener(type, f) {
      n[`on${type}`] = f;
    },
    append: (...c) => n.children.push(...c),
    remove() {},
    getBoundingClientRect: () => ({ width: 760, height: 640 }),
  };
  Object.defineProperty(n, "textContent", {
    get: () => n.text + n.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""),
    set: (v) => ((n.text = v), (n.children = [])),
  });
  n.text = "";
  return n;
};
globalThis.document = { createElement: node, getElementById: () => node("div"), querySelector: () => null };
globalThis.addEventListener = (type, f) => (listeners[type] = f);
globalThis.removeEventListener = () => {};
globalThis.window = { __TAURI__: { core: { invoke: async () => null } } };

const { openPanel } = await import("../../src/panel.js");

test("a refused write from the panel shows on its error line, a full store with the way to Settings", () => {
  const opened = [];
  const env = {
    vars: () => ({}), variant: () => null, runner: () => false, locale: "en", timeZone: "UTC", answer() {}, result() {},
    errorText: (w, message, code) => (code === "QUOTA_EXCEEDED" ? `The storage of ${w.cfg.title} is full (${message}).` : message),
    openData: (w) => opened.push(w.cfg.plugin),
  };
  const w = { id: "vocab-1", cfg: { title: "Vocab", plugin: "cleon.vocab", src: "http://plugin.localhost/vocab/index.html" } };
  let panel;
  document.getElementById = () => ({ append: (...c) => (panel = c[1]) });
  openPanel(w, "all", null, env);
  const [, err, frame] = panel.children;
  const say = (data) => listeners.message({ source: frame.contentWindow, data: { glyx: 1, ...data } });
  assert.equal(err.hidden, true);
  say({ type: "status", status: "error", message: "5 MB", code: "QUOTA_EXCEEDED" });
  assert.equal(panel.dataset.status, "error");
  assert.equal(err.hidden, false);
  assert.match(err.textContent, /^The storage of Vocab is full \(5 MB\)\./);
  const fix = err.children.find((c) => c.tag === "button");
  assert.equal(fix.textContent, "Open Settings › Data & backups");
  fix.onclick();
  assert.deepEqual(opened, ["cleon.vocab"]);
  // Another refusal (read-only data) says the host's sentence, with no button.
  openPanel(w, "all", null, env);
  const [, err2, frame2] = panel.children;
  listeners.message({ source: frame2.contentWindow, data: { glyx: 1, type: "status", status: "error", message: "This data was made by a newer version of the plugin.", code: "READ_ONLY" } });
  assert.equal(err2.textContent, "This data was made by a newer version of the plugin.");
  assert.ok(!err2.children.some((c) => c.tag === "button"));
  // Fine again: the line goes.
  listeners.message({ source: frame2.contentWindow, data: { glyx: 1, type: "status", status: "ok" } });
  assert.equal(err2.hidden, true);
});
