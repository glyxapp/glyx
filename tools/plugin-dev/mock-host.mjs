// A plugin in Node, for its tests (docs/sdk-kit.md §4.2): the real SDK and the plugin's own
// scripts run in a VM, with a forgiving stand-in for the page's DOM, and host-core.mjs answers
// their calls as Glyx would. What a test reads is what the plugin kept (its states, tables,
// options) and what it asked (toasts, notifications), not how it looks.
//
//   import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";
//   const p = await mockHost("packages/cleon.portfolio", { locale: "vi-VN" });
//   await p.command("add", "mua 100 FPT 95k");
//   p.rows("txns")            // [{ id, symbol: "FPT", qty: 100, … }]
//   p.said                    // [["toast", "Đã lưu"], …]
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { devHost, contextFor } from "./host-core.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * An element that takes whatever a page does to it: properties are kept, unknown methods do
 * nothing, children are kept for `textContent`. Enough for a page to run, not to lay out.
 */
function stubElement(tag = "div") {
  const kids = [];
  const attrs = {};
  const classes = new Set();
  const own = {
    tagName: String(tag).toUpperCase(),
    children: kids,
    childNodes: kids,
    dataset: {},
    style: new Proxy({ setProperty() {}, removeProperty() {} }, { get: (t, k) => (k in t ? t[k] : ""), set: (t, k, v) => ((t[k] = v), true) }),
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), toggle: (c, on) => ((on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c), classes.has(c)), contains: (c) => classes.has(c) },
    append: (...n) => kids.push(...n.map((x) => (typeof x === "string" ? textNode(x) : x))),
    appendChild: (n) => (kids.push(n), n),
    prepend: (...n) => kids.unshift(...n),
    replaceChildren: (...n) => kids.splice(0, kids.length, ...n.map((x) => (typeof x === "string" ? textNode(x) : x))),
    remove() {},
    setAttribute: (k, v) => (attrs[k] = String(v)),
    getAttribute: (k) => attrs[k] ?? null,
    removeAttribute: (k) => delete attrs[k],
    toggleAttribute: (k, on) => (on ? (attrs[k] = "") : delete attrs[k]),
    hasAttribute: (k) => k in attrs,
    addEventListener() {},
    removeEventListener() {},
    querySelector: (sel) => query(self, sel)[0] ?? null,
    querySelectorAll: (sel) => query(self, sel),
    // Null when it has none, as in a browser: a page may ask for it on a timer, after the test.
    get firstElementChild() {
      return kids.find((k) => k.nodeType !== 3) ?? null;
    },
    closest: () => null,
    // A form's submit runs its onsubmit, as a browser's would.
    requestSubmit() {
      self.onsubmit?.({ preventDefault() {}, target: self });
    },
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    focus() {},
    blur() {},
    click() {
      self.onclick?.({ preventDefault() {}, target: self, currentTarget: self });
    },
    cloneNode: () => stubElement(tag),
    // A canvas that draws nothing: the SDK draws a glance's emoji as an icon on one.
    getContext: () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ width: 0 })), set: (t, k, v) => ((t[k] = v), true) }),
    toDataURL: () => "data:image/png;base64,",
    get textContent() {
      return kids.map((k) => k.textContent ?? "").join("");
    },
    set textContent(v) {
      kids.splice(0, kids.length, textNode(String(v ?? "")));
    },
  };
  own.classes = classes;
  const self = new Proxy(own, {
    get: (t, k) => (k in t ? t[k] : typeof k === "string" && /^[a-z]/.test(k) && !["value", "hidden", "id", "className", "title", "disabled", "checked", "innerHTML", "type", "src", "href", "placeholder", "onclick", "onsubmit", "onkeydown", "oninput", "onchange"].includes(k) ? () => undefined : undefined),
    set: (t, k, v) => ((t[k] = v), true),
  });
  return self;
}

/**
 * `querySelectorAll` for the simple selectors tests use: `tag`, `.class`, `tag.class.other`, and
 * a descendant chain of them ("form .input"). Enough to find a button and click it.
 */
function matches(el, part) {
  const [tag, ...cls] = part.split(".");
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  const have = new Set([...String(el.className || "").split(/\s+/).filter(Boolean), ...(el.classes || [])]);
  return cls.every((c) => have.has(c));
}
function query(root, sel) {
  const parts = sel.trim().split(/\s+/);
  const out = [];
  const walk = (el, at) => {
    for (const k of el.children || []) {
      if (k.nodeType === 3) continue;
      const next = matches(k, parts[at]) ? at + 1 : at;
      if (next === parts.length) out.includes(k) || out.push(k);
      walk(k, next === parts.length ? at : next);
    }
  };
  walk(root, 0);
  return out;
}
const textNode = (text) => ({ nodeType: 3, textContent: text });
const unref = (t) => (t?.unref?.(), t);

/**
 * Runs the plugin in folder `dir` (relative to the repo, or absolute). `o`: `config` (its
 * options), `store` (states and storage to start from), `locale`, `mode` ("card" or "panel"),
 * `fetch(url, init)` → { status, text } for its requests (none: OFFLINE), `confirm(text)`,
 * `refuse(method, args)` → an error code to answer a call with instead (a read-only data folder),
 * `slow(method, args)` → how many ms to answer a call later (a git that takes its time),
 * `route` ({ name, params }) the screen a panel opens at.
 */
export async function mockHost(dir, o = {}) {
  const base = path.resolve(ROOT, dir);
  const manifest = JSON.parse(readFileSync(path.join(base, "manifest.json"), "utf8"));
  const sdk = readFileSync(path.join(ROOT, "sdk/glyx-sdk.js"), "utf8");
  const said = [];
  const listeners = [];
  const ids = new Map();
  const document = {
    documentElement: stubElement("html"),
    head: stubElement("head"),
    body: stubElement("body"),
    visibilityState: "visible",
    fonts: { ready: Promise.resolve() },
    createElement: (t) => stubElement(t),
    createElementNS: (_, t) => stubElement(t),
    createTextNode: textNode,
    getElementById: (id) => (ids.has(id) ? ids.get(id) : ids.set(id, Object.assign(stubElement(), { id })).get(id)),
    // Over every element the page took by id (its root), as if they were in the body.
    querySelector: (sel) => document.querySelectorAll(sel)[0] ?? null,
    querySelectorAll: (sel) => [...ids.values()].flatMap((el) => (matches(el, sel.trim().split(/\s+/)[0]) && !sel.trim().includes(" ") ? [el] : []).concat(el.querySelectorAll(sel))),
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
  };
  const win = {
    console, URL, URLSearchParams, Intl, Date, Math, JSON, Promise, Map, Set, WeakMap, Array, Object, String, Number, Boolean, Symbol, Error, RegExp, TextEncoder, TextDecoder, AbortController, structuredClone, btoa, atob,
    // The page's timers keep nothing alive: a widget that ticks each second would hold the test
    // run open for good once its tests are done. They fire while a test waits (settle).
    setTimeout: (...a) => unref(setTimeout(...a)), clearTimeout, setInterval: (...a) => unref(setInterval(...a)), clearInterval, queueMicrotask,
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
    navigator: { language: o.locale || "en-US" },
    document,
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => new Proxy({}, { get: () => "" }),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    addEventListener: (type, cb) => type === "message" && listeners.push(cb),
    removeEventListener() {},
    getSelection: () => null,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  win.window = win;
  win.globalThis = win;
  win.self = win;
  const toPage = (data) => listeners.forEach((cb) => cb({ source: win.parent, data: Object.assign({ glyx: 1 }, data) }));
  const host = devHost(manifest, {
    sdk,
    config: o.config,
    store: o.store,
    send: (e) => setTimeout(() => toPage(e), 0),
    log: (kind, what) => said.push([kind, what]),
    confirm: o.confirm,
    fetch: o.fetch,
    lanReceive: o.lanReceive,
  });
  const posts = [];
  win.parent = {
    postMessage(msg) {
      const m = JSON.parse(JSON.stringify(msg));
      if (typeof m.id === "number" && m.method) {
        const refused = o.refuse?.(m.method, m.args);
        if (refused) return setTimeout(() => toPage({ id: m.id, ok: false, error: { code: refused, message: `refused: ${refused}` } }), 0);
        const later = o.slow?.(m.method, m.args) || 0;
        (later ? new Promise((r) => setTimeout(r, later)) : Promise.resolve()).then(() => host.answer(m.method, m.args)).then((result) => toPage({ id: m.id, ok: true, result }), (e) => toPage({ id: m.id, ok: false, error: { code: e.code || "INTERNAL", message: String(e.message || e) } }));
      } else posts.push(m);
    },
  };
  vm.createContext(win);
  // The scripts of its page, in order: the SDK where it loads it, its own files after.
  const entry = (o.mode === "panel" && manifest.contributes?.apps?.[0]?.screen?.entry) || manifest.entry || "index.html";
  const html = readFileSync(path.join(base, entry), "utf8");
  for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
    const file = src.startsWith("/_sdk/") ? path.join(ROOT, "sdk", src.slice(6)) : path.join(base, src);
    vm.runInContext(readFileSync(file, "utf8"), win, { filename: file });
  }
  toPage({ event: "theme", data: { scheme: "dark" } });
  toPage({ event: "context", data: contextFor({ mode: o.mode || "card", locale: o.locale || "en-US", apiVersion: manifest.apiVersion, route: o.route || null }) });
  toPage({ event: "refresh", data: "init" });
  const settle = async (ms = 30) => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, ms));
  };
  await settle();
  let seq = 0;
  return {
    manifest,
    /** The page's own `host`, as the plugin sees it. */
    host: win.host,
    /** Runs code in the page (its globals: the plugin's functions and consts). */
    run: (code) => vm.runInContext(code, win),
    /** What only a person would have seen: [kind, text] of toasts, notifications, alarms. */
    said,
    /** What the page told the shell besides calls (status, glance, commandDone…). */
    posts,
    /** The options as the host has them now. */
    get config() {
      return host.config;
    },
    /** A state's value as the host has it. */
    state: (name) => JSON.parse(JSON.stringify(host.store.states[manifest.state?.[name]?.key || name]?.value ?? null)),
    /** A table's rows as the host has them, each with its id. */
    rows(name) {
      const v = host.store.states[manifest.state?.[name]?.key || name]?.value || {};
      return Object.entries(v).map(([id, r]) => Object.assign({ id }, r));
    },
    /** Runs the package's command `id` with `text`, as the palette does; resolves how it went. */
    async command(id, text = "") {
      const s = String(++seq);
      toPage({ event: "command", data: { id, text, seq: s } });
      for (let i = 0; i < 100; i++) {
        const done = posts.find((p) => p.type === "commandDone" && p.seq === s);
        if (done) return done;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`command ${id}: no answer`);
    },
    /** Waits for the page to finish what it started. */
    settle,
  };
}
