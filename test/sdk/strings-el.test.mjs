// node --test test/sdk/strings-el.test.mjs
// host.strings and host.el in glyx-sdk.js: the two helpers every widget's page had its own copy
// of (`T(key, vars)` over a table of texts, and `el(tag, className, ...children)`). The SDK runs
// in a bare VM whose document makes the elements of test/support/dom.mjs. Also here: the widgets'
// tests get the same two from one place, and no built-in widget keeps a copy.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import vm from "node:vm";
import { fakeDom } from "../support/dom.mjs";
import { hostHelpers } from "../support/host-helpers.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/** `host` as the SDK makes it, in a page of the given language. */
function sdkHost(language = "en-US") {
  const { document: dom } = fakeDom();
  const bare = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, toggleAttribute() {} });
  const win = {
    console, navigator: { language }, AbortController, Intl,
    document: { visibilityState: "visible", documentElement: bare(), body: null, addEventListener() {}, querySelectorAll: () => [], createElement: dom.createElement },
    addEventListener() {}, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0,
  };
  win.window = win;
  win.parent = { postMessage() {} };
  vm.createContext(win);
  vm.runInContext(read("sdk/glyx-sdk.js"), win);
  return win.host;
}

const STR = {
  hello: { en: "Hello {name}", vi: "Chào {name}" },
  left: { en: "{n} of {total} left", vi: "còn {n}/{total}" },
  twice: { en: "{a} and {a}" },
  plain: "As it is: {x}",
  odd: { en: "{not a name} {} {ok}" },
};

test("host.strings: T(key, vars) picks the text as host.t does and fills each {name}", () => {
  const T = sdkHost().strings(STR);
  assert.equal(T("hello", { name: "Lan" }), "Hello Lan");
  assert.equal(T("left", { n: 3, total: 10 }), "3 of 10 left");
  assert.equal(T("twice", { a: "x" }), "x and x");
  // A string is its own text in every language; its names are filled too.
  assert.equal(T("plain", { x: 1 }), "As it is: 1");
  // The page's language, then its base, then English.
  const vi = sdkHost("vi-VN").strings(STR);
  assert.equal(vi("hello", { name: "Lan" }), "Chào Lan");
  assert.equal(vi("twice", { a: "x" }), "x and x");
});

test("host.strings: a name vars lacks, or holds as null, leaves nothing; 0 and false are written", () => {
  const T = sdkHost().strings(STR);
  assert.equal(T("hello"), "Hello ");
  assert.equal(T("hello", {}), "Hello ");
  assert.equal(T("hello", { name: null }), "Hello ");
  assert.equal(T("left", { n: 0, total: false }), "0 of false left");
  // Only {word} is a name: anything else stays as written.
  assert.equal(T("odd", { ok: "yes" }), "{not a name} {} yes");
  // A value is put in as it is, not read again for names of its own.
  assert.equal(T("hello", { name: "{name}" }), "Hello {name}");
  // A key the table lacks gives "", as host.t(undefined) does.
  assert.equal(T("missing", { name: "x" }), "");
});

test("host.strings: the table is read at each call, so a text added later is found", () => {
  const table = { a: { en: "A" } };
  const T = sdkHost().strings(table);
  table.b = { en: "B {n}" };
  assert.equal(T("b", { n: 2 }), "B 2");
});

test("host.el: a new element with its class and its children in order", () => {
  const { el } = sdkHost();
  const b = el("b", "", "bold");
  const li = el("li", "row on", "Name: ", b, 5);
  assert.equal(li.tagName, "LI");
  assert.equal(li.className, "row on");
  assert.deepEqual(li.childNodes, ["Name: ", b, 5]);
  assert.equal(li.textContent, "Name: bold5");
  assert.equal(b.parentNode, li);
  // No class for "", null or none given.
  for (const none of [el("i", ""), el("i", null), el("i")]) {
    assert.equal(none.hasAttribute("class"), false);
    assert.equal(none.childNodes.length, 0);
  }
});

test("host.el: null, undefined and \"\" are left out; 0 and false are text; markup stays text", () => {
  const { el } = sdkHost();
  const kept = el("span", "x", null, "a", undefined, "", 0, false);
  assert.deepEqual(kept.childNodes, ["a", 0, false]);
  assert.equal(kept.textContent, "a0false");
  // A child is appended, never parsed: text with tags in it makes no element.
  const text = el("p", "", "<img src=x onerror=alert(1)>");
  assert.equal(text.children.length, 0);
  assert.equal(text.textContent, "<img src=x onerror=alert(1)>");
});

test("host.supports names both", () => {
  const host = sdkHost();
  assert.equal(host.supports("strings"), true);
  assert.equal(host.supports("el"), true);
});

test("the widgets' tests take both from the SDK's source: a fake host with hostHelpers does the same", () => {
  const { document } = fakeDom();
  const page = hostHelpers({ document, host: { t: (s) => (typeof s === "string" ? s : s.vi ?? s.en) } });
  const T = page.host.strings(STR);
  // Over the fake's own t (here: Vietnamese first).
  assert.equal(T("left", { n: 3, total: 10 }), "còn 3/10");
  assert.equal(T("hello"), "Chào ");
  const li = page.host.el("li", "row", "a", null, "", page.host.el("b", "", 0));
  assert.equal(li.className, "row");
  assert.equal(li.childNodes.length, 2);
  assert.equal(li.textContent, "a0");
  // The page's document is read when an element is made: one set later is the one used.
  const later = hostHelpers({ host: { t: (s) => s } });
  later.document = document;
  assert.equal(later.host.el("i", "k").className, "k");
});

/** The .js files under `dir`, as repo paths. */
function scripts(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".js"))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).split(sep).join("/"));
}

test("no built-in widget keeps its own copy of T's substitution or of el", () => {
  const files = [...scripts("plugins"), ...scripts("sdk")].filter((p) => p !== "sdk/glyx-sdk.js");
  assert.ok(files.length > 60, "the widgets' scripts were found");
  const fill = files.filter((p) => read(p).includes(String.raw`.replace(/\{(\w+)\}/g`));
  assert.deepEqual(fill, [], "const T = host.strings(STR)");
  const same = files.filter((p) => /\.append\(\.\.\.children\.filter\(\(c\) => c != null && c !== ""\)\)/.test(read(p)));
  assert.deepEqual(same, [], "const el = host.el");
  // An el that takes one text and sets textContent does what host.el does with one child.
  const oneText = files.filter((p) => /\bel\b[^\n]*\((tag|t), \w+, text\)[^\n]*\{\r?\n[^\n]*document\.createElement/.test(read(p)));
  assert.deepEqual(oneText, [], "const el = host.el");
});
