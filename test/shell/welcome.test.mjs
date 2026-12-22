// node --test test/shell/welcome.test.mjs
// The welcome (src/welcome.js): asked only while glyx.yml is still the sample a first run wrote,
// and only once; each answer opens the Gallery's templates of a tag that glyx.org's catalog has;
// any way of closing it counts as answered.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Just enough of a page for h() and modal(): elements with attributes, children and listeners.
const made = [];
const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], listeners: {}, classList: { add() {} }, dataset: {},
    setAttribute: (k, v) => (n.attrs[k] = v), toggleAttribute() {}, addEventListener: (k, f) => (n.listeners[k] = f),
    append: (...c) => n.children.push(...c), remove() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, contains: () => false,
  };
  made.push(n);
  return n;
};
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
// Its dialog listens on the window for a key pressed with the focus on nothing (dom.js trapFocus).
globalThis.addEventListener = () => {};
globalThis.document = {
  createElement: node, createElementNS: (_, tag) => node(tag), documentElement: node("html"), querySelectorAll: () => [], activeElement: null,
  getElementById: () => node("div"),
};
Object.defineProperty(globalThis, "navigator", { value: { language: "vi-VN" }, configurable: true });

const { USES, shouldWelcome, maybeWelcome, appsSection } = await import("../../src/welcome.js");

test("welcome: only on the sample, read without an error, and not answered before", () => {
  assert.equal(shouldWelcome({ sample: true }, false), true);
  assert.equal(shouldWelcome({ sample: false }, false), false);
  assert.equal(shouldWelcome({ sample: true, parseError: "line 3" }, false), false);
  assert.equal(shouldWelcome({ sample: true }, true), false);
  assert.equal(shouldWelcome(null, false), false);
});

test("welcome: every answer is a tag glyx.org's templates have (its published catalog in the website repo, when it is there)", () => {
  let tags;
  try {
    const catalog = JSON.parse(readFileSync(new URL("../../../glyx-website/catalog/catalog.json", import.meta.url), "utf8"));
    tags = new Set(catalog.templates.flatMap((t) => t.tags || []));
  } catch {
    // Not beside this repo: the tags the catalog had when this was written.
    tags = new Set(["dev", "ai", "work", "finance", "learning", "family", "gaming", "calm"]);
  }
  for (const u of USES) assert.ok(tags.has(u.tag), u.tag);
  assert.equal(new Set(USES.map((u) => u.tag)).size, USES.length);
  for (const u of USES) assert.ok(u.label.en && u.label.vi, u.tag);
});

/** The welcome shown: its buttons by their text, and what the Gallery was asked. */
async function shown() {
  made.length = 0;
  const opened = [];
  const invoke = async (cmd) => (cmd === "settings_head" ? { sample: true } : null);
  const answer = maybeWelcome({ invoke, openGallery: (tab, f) => opened.push([tab, f]) });
  await new Promise((r) => setTimeout(r, 0));
  const textOf = (n) => (typeof n === "string" ? n : (n.children || []).map(textOf).join(""));
  const buttons = made.filter((n) => n.tag === "button");
  const click = (label) => buttons.find((b) => textOf(b).includes(label)).listeners.click?.() ?? buttons.find((b) => textOf(b).includes(label)).attrs.onclick?.();
  return { answer, opened, click, buttons, textOf };
}

test("welcome: an answer opens the Gallery's templates of its tag, and it is not asked again", async () => {
  store.clear();
  const w = await shown();
  assert.ok(w.buttons.some((b) => w.textOf(b).includes("Lập trình")), "in the app's language");
  w.click("Học tập");
  assert.equal(await w.answer, "learning");
  assert.deepEqual(w.opened, [["templates", { tag: "learning" }]]);
  assert.equal(store.get("glyx.welcomed"), "1");
  assert.equal(await maybeWelcome({ invoke: async () => ({ sample: true }), openGallery: () => assert.fail("asked again") }), null);
});

test("welcome: every template, or keeping the sample, are answers too", async () => {
  store.clear();
  let w = await shown();
  w.click("Xem tất cả mẫu");
  assert.equal(await w.answer, "");
  assert.deepEqual(w.opened, [["templates", {}]]);
  store.clear();
  w = await shown();
  w.click("Giữ dashboard này");
  assert.equal(await w.answer, null);
  assert.deepEqual(w.opened, []);
  assert.equal(store.get("glyx.welcomed"), "1");
});

test("welcome: the mini apps not built in, each added through the gallery's confirmation; none, no section", async () => {
  made.length = 0;
  const installed = [];
  const box = appsSection({
    apps: async () => [{ id: "cleon.gplx", name: "Driving theory", sizeText: "3.4 MB download", link: "glyx://install?url=https://glyx.org/catalog/sources/cleon.gplx.zip" }],
    install: (link) => installed.push(link),
  });
  assert.equal(box.attrs.hidden, "");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(box.hidden, false);
  const textOf = (n) => (typeof n === "string" ? n : (n.children || []).map(textOf).join(""));
  assert.match(textOf(box), /Driving theory · 3\.4 MB download/);
  const add = made.find((n) => n.tag === "button");
  add.listeners.click();
  assert.deepEqual(installed, ["glyx://install?url=https://glyx.org/catalog/sources/cleon.gplx.zip"]);
  assert.equal(add.disabled, true);

  const none = appsSection({ apps: async () => [] });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(none.attrs.hidden, "");
  assert.equal(none.hidden, undefined);
  assert.equal(none.children.length, 0);
});
