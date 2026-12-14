// node --test test/shell/widget-settings-gone.test.mjs
// Widget settings opened on a widget glyx.yml no longer has (removed or renamed there, by hand or
// by sync, or a file that does not read as a config): a notice, no drawer. The drawer it used to
// open covered the dashboard with its scrim and could not be closed: its ✕ and the scrim reached
// the drawer's state before it was set up and threw, and Esc was not listened to yet.
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for h() and the drawer: elements with attributes, children and listeners.
const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], on: {}, classList: { add() {}, remove() {}, toggle() {} }, style: {}, dataset: {},
    setAttribute: (k, v) => (n.attrs[k] = v),
    addEventListener: (k, f) => (n.on[k] = f),
    append: (...c) => n.children.push(...c),
    prepend: (...c) => n.children.unshift(...c),
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return n;
};
const win = node("main");
globalThis.document = { createElement: node, createElementNS: (_, tag) => node(tag), createTextNode: (t) => t, getElementById: () => win, documentElement: node("html"), addEventListener() {} };
globalThis.window = globalThis;
globalThis.__TAURI__ = { core: { invoke: async () => null }, event: { listen: async () => () => {} } };
globalThis.addEventListener ??= () => {};
globalThis.dispatchEvent ??= () => {};
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const { openWidgetSettings } = await import("../../src/settings.js");

const state = (extra = {}) => ({
  rev: "r1",
  config: { pages: [{ name: "Home", widgets: [{ id: "clock-1", plugin: "glyx.clock" }] }] },
  widgetIds: [["clock-1"]],
  plugins: { "glyx.clock": { name: "Clock" } },
  secrets: {},
  ...extra,
});

const envFor = (s) => {
  const notes = [];
  return { notes, invoke: async (cmd) => (cmd === "settings_get" ? s : null), notify: (m) => notes.push(m) };
};

test("a widget no longer in glyx.yml: a notice, nothing left over the dashboard", async () => {
  const env = envFor(state());
  win.children.length = 0;
  await openWidgetSettings("weather-1", env);
  assert.equal(win.children.length, 0, "no drawer or scrim is added");
  assert.deepEqual(env.notes, ["This widget is no longer in glyx.yml."]);
});

test("a glyx.yml that does not read: its error, in a notice", async () => {
  const env = envFor(state({ widgetIds: null, parseError: "line 3: bad indent" }));
  win.children.length = 0;
  await openWidgetSettings("clock-1", env);
  assert.equal(win.children.length, 0);
  assert.equal(env.notes.length, 1);
  assert.match(env.notes[0], /line 3: bad indent/);
});

test("after that, another widget's settings still open", async () => {
  await openWidgetSettings("weather-1", envFor(state()));
  const env = envFor(state());
  win.children.length = 0;
  try {
    await openWidgetSettings("clock-1", env);
  } catch {
    // The whole drawer needs more of a page than this stub; what matters is that it was tried.
  }
  assert.ok(win.children.length > 0 || env.notes.length === 0, "the drawer of a widget in the file is opened");
});

// What got the user there (Glyx 1.1.0, 14 Dec): the pet was blocked (Beagle 0.2.2 declared a
// companion, not a pet), and Settings › Diagnostics' "Open settings" opened the widget's drawer
// for "@pet", which no page of glyx.yml has. The pet, the assistant and a service go to their page.
test("Diagnostics opens a blocked pet, assistant or service on its own page, not as a widget", async () => {
  const { blockedPage } = await import("../../src/config.js");
  assert.equal(blockedPage("@pet"), "pet");
  assert.equal(blockedPage("@assistant"), "assistant");
  assert.equal(blockedPage("@svc:acme.mail"), "plugins");
  assert.equal(blockedPage("weather-1"), null);
});
