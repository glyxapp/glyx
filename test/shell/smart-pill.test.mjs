// node --test test/shell/smart-pill.test.mjs
// The smart pill in Settings › Tray & pills (src/tray-settings.js): added with the values that suit
// it, its values taken out, put ahead and added; and the shell's motion on its three times.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], on: {}, isConnected: false, value: "",
    setAttribute: (k, v) => (n.attrs[k] = v), addEventListener: (k, f) => (n.on[k] = f),
    append: (...c) => n.children.push(...c), replaceChildren: (...c) => (n.children = c),
    get options() { return n.children.filter((c) => c.tag === "option"); },
  };
  return n;
};
globalThis.document = { createElement: node };
const { labelPage } = await import("../../src/tray-settings.js");
const all = (n) => [n, ...(n?.children || []).flat().flatMap((c) => (c && typeof c === "object" ? all(c) : []))];

const source = (plugin, label) => ({ key: plugin, id: plugin, plugin, channel: "", label, first: true });
const SOURCES = [source("glyx.weather", "Weather"), source("glyx.media", "Now playing"), source("glyx.timer", "Timer")];

function page(t, pills) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const draft = { label: { pills, overlay: { corner: "bottom-right", detail: "full", opacity: 0.9 } } };
  const ctx = {
    draft, orig: { label: {} }, sources: SOURCES, build() {}, previewLabel: () => Promise.resolve(), invoke: () => Promise.resolve({ tray: null, pills: {} }),
    keyOf: (s) => s, pickSource: (v) => v, sourceOptions: () => SOURCES.map((x) => [x.key, x.label]),
    group: (_t, _d, ...items) => Object.assign(node("section"), { children: items }), item: (...x) => Object.assign(node("item"), { children: x.filter((y) => y?.tag) }),
    seg: () => [null, node("seg")], select: () => node("select"), slider: () => node("slider"), toggle: () => node("toggle"),
  };
  const els = labelPage(ctx).flatMap(all);
  const pick = (name) => els.find((e) => e.attrs["aria-label"] === name);
  return { draft, pick, els };
}

test("a new smart pill starts with the values that suit it, the pressing ones first", (t) => {
  const p = page(t, []);
  const add = p.pick("Add a pill");
  add.value = "@smart";
  add.onchange();
  assert.deepEqual(p.draft.label.pills, [{ source: "@smart", from: ["glyx.timer", "glyx.media"] }]);
  // One is enough: it is not offered again.
  assert.ok(!page(t, p.draft.label.pills).pick("Add a pill").options.some((o) => o.attrs.value === "@smart" || o.value === "@smart"));
});

test("its values are taken out, moved ahead and added; its detail stays", (t) => {
  const pill = () => [{ source: "@smart", detail: "compact", from: ["glyx.timer", "glyx.media"] }];
  let p = page(t, pill());
  p.pick("Take Timer out").on.click();
  assert.deepEqual(p.draft.label.pills, [{ source: "@smart", detail: "compact", from: ["glyx.media"] }]);
  p = page(t, pill());
  p.pick("Move Now playing ahead").on.click();
  assert.deepEqual(p.draft.label.pills[0].from, ["glyx.media", "glyx.timer"]);
  p = page(t, pill());
  const add = p.pick("Add a value to the smart pill");
  add.value = "glyx.weather";
  add.onchange();
  assert.deepEqual(p.draft.label.pills[0].from, ["glyx.timer", "glyx.media", "glyx.weather"]);
});

test("transitions of the shell and the SDK take their time from the motion tokens", () => {
  for (const file of ["src/shell.css", "src/actions.css", "sdk/glyx-sdk.css"]) {
    const css = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    // A time under .3 s as a transition's duration: the first time after the property's name.
    const own = [...css.matchAll(/(?<![-\w])transition:([^;}]*)/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/)).filter((x) => /^\s*[\w-]+\s+\.[12]\d?s/.test(x) && !/linear/.test(x));
    assert.deepEqual(own, [], `${file}: use --mo-fast, --mo-base or --mo-slow`);
  }
});
