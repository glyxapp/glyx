// The Vocabulary page in a bare VM for the tests (cleon.vocab*.test.mjs): the real English pack,
// then the scripts index.html loads, in its order (the SDK aside), and those the page adds itself
// for the frame it is (main.js loadParts: the screen's in a panel, the quick quiz's in a quiz
// card, none in another card), run as it asks for them, over a small DOM, with a host
// whose states record what is written and show it at once, its timers recorded (none may be set)
// and its clock pinned at 2026-11-10 09:00 UTC. studyPrefs is the 0.6 flow's ({mix: "classic",
// home: false}) unless a test gives its own, so the tests written for 0.6 still drive it.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

export const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const DIR = "../../packages/cleon.vocab/";
export const plain = (v) => JSON.parse(JSON.stringify(v));

/**
 * A DOM just large enough for the screen: elements with children, classes, attributes, text,
 * listeners, focus, and querySelector over simple selectors (tag, .class, #id, [attr], [attr=v],
 * joined, with descendant combinators and commas).
 */
export function makeDom() {
  const ids = new Map();
  const doc = { activeElement: null, listeners: {}, visibilityState: "visible" };
  const textNode = (t) => ({ nodeType: 3, parentNode: null, get textContent() { return t; } });
  const parse = (sel) => sel.split(",").map((s) => s.trim().split(/\s+/).map((part) => {
    const c = { tag: null, cls: [], id: null, attrs: [] };
    for (const m of part.matchAll(/([.#]?)([\w-]+)|\[([\w-]+)(?:=([^\]]+))?\]/g)) {
      if (m[3]) c.attrs.push([m[3], m[4]?.replace(/^["']|["']$/g, "")]);
      else if (m[1] === ".") c.cls.push(m[2]);
      else if (m[1] === "#") c.id = m[2];
      else c.tag = m[2].toUpperCase();
    }
    return c;
  }));
  const one = (n, c) => n?.nodeType === 1 && (!c.tag || n.tagName === c.tag) && (!c.id || n.id === c.id)
    && c.cls.every((k) => n.classList.contains(k)) && c.attrs.every(([k, v]) => (v == null ? n.hasAttribute(k) : n.getAttribute(k) === v));
  const matches = (n, sel) => parse(sel).some((chain) => {
    if (!one(n, chain[chain.length - 1])) return false;
    let at = n.parentNode;
    for (let i = chain.length - 2; i >= 0; i--) {
      while (at && !one(at, chain[i])) at = at.parentNode;
      if (!at) return false;
      at = at.parentNode;
    }
    return true;
  });
  function elem(tag) {
    const cls = new Set();
    const attrs = {};
    const n = {
      nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentNode: null, dataset: {}, handlers: {},
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      get children() { return this.childNodes.filter((c) => c.nodeType === 1); },
      get firstChild() { return this.childNodes[0] || null; },
      get className() { return [...cls].join(" "); },
      set className(v) { cls.clear(); for (const k of String(v).split(/\s+/).filter(Boolean)) cls.add(k); },
      classList: { add: (...k) => k.forEach((x) => cls.add(x)), remove: (...k) => k.forEach((x) => cls.delete(x)), contains: (k) => cls.has(k), toggle: (k, on = !cls.has(k)) => (on ? cls.add(k) : cls.delete(k), on) },
      get id() { return attrs.id || ""; },
      set id(v) { attrs.id = v; ids.set(v, n); },
      get textContent() { return this.childNodes.map((c) => c.textContent).join(""); },
      set textContent(v) { this.replaceChildren(...(v === "" || v == null ? [] : [String(v)])); },
      set innerHTML(v) { this.replaceChildren(); },
      append(...xs) {
        for (const x of xs) {
          const c = typeof x === "object" && x ? x : textNode(String(x));
          c.parentNode?.childNodes && c.parentNode !== n && c.parentNode.childNodes.splice(c.parentNode.childNodes.indexOf(c), 1);
          if (c.parentNode === n) n.childNodes.splice(n.childNodes.indexOf(c), 1);
          c.parentNode = n;
          n.childNodes.push(c);
        }
      },
      before(...xs) {
        const p = n.parentNode;
        if (!p) return;
        for (const x of xs) {
          const c = typeof x === "object" && x ? x : textNode(String(x));
          if (c.parentNode?.childNodes) c.parentNode.childNodes.splice(c.parentNode.childNodes.indexOf(c), 1);
          c.parentNode = p;
          p.childNodes.splice(p.childNodes.indexOf(n), 0, c);
        }
      },
      prepend(...xs) {
        const rest = n.childNodes.splice(0);
        n.append(...xs);
        n.childNodes.push(...rest);
      },
      replaceChildren(...xs) {
        for (const c of n.childNodes) c.parentNode = null;
        n.childNodes = [];
        n.append(...xs);
      },
      replaceWith(x) {
        const p = n.parentNode;
        if (!p) return;
        p.childNodes[p.childNodes.indexOf(n)] = x;
        x.parentNode = p;
        n.parentNode = null;
      },
      remove() {
        n.parentNode?.childNodes.splice(n.parentNode.childNodes.indexOf(n), 1);
        n.parentNode = null;
      },
      setAttribute(k, v) { attrs[k] = String(v); if (k === "id") ids.set(String(v), n); },
      getAttribute: (k) => (k in attrs ? attrs[k] : k === "class" ? n.className : null),
      removeAttribute: (k) => void delete attrs[k],
      hasAttribute: (k) => k in attrs,
      toggleAttribute(k, on = !(k in attrs)) { if (on) attrs[k] = ""; else delete attrs[k]; return on; },
      addEventListener(type, cb) { (n.handlers[type] ||= []).push(cb); },
      dispatch(type, ev = {}) { for (const cb of n.handlers[type] || []) cb({ target: n, preventDefault() {}, stopPropagation() {}, ...ev }); },
      click() { n.dispatch("click"); },
      focus() { doc.activeElement = n; },
      contains(x) { for (let at = x; at; at = at.parentNode) if (at === n) return true; return false; },
      closest(sel) { for (let at = n; at?.nodeType === 1; at = at.parentNode) if (matches(at, sel)) return at; return null; },
      matches: (sel) => matches(n, sel),
      querySelectorAll(sel) {
        const out = [];
        const walk = (p) => { for (const c of p.childNodes) if (c.nodeType === 1) { if (matches(c, sel)) out.push(c); walk(c); } };
        walk(n);
        return out;
      },
      querySelector: (sel) => n.querySelectorAll(sel)[0] || null,
      getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, bottom: 0 }),
    };
    return n;
  }
  Object.assign(doc, {
    documentElement: elem("html"), body: elem("body"), head: elem("head"),
    createElement: elem, createElementNS: (_, t) => elem(t), createTextNode: textNode,
    getElementById(id) {
      if (!ids.has(id)) { const n = elem("div"); n.id = id; }
      return ids.get(id);
    },
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener(type, cb) { (doc.listeners[type] ||= []).push(cb); },
  });
  return doc;
}

/** A state handle as the SDK gives one: its writes recorded as [name, op, arg], shown at once in `value`. */
export function handle(writes, name, value) {
  const h = { value, listeners: [] };
  h.ops = (ops) => {
    writes.push([name, "ops", plain(ops)]);
    let set = new Set(h.value || []);
    for (const o of ops) for (const v of o.values) o.op === "add" ? set.add(v) : set.delete(v);
    h.value = [...set];
    return Promise.resolve();
  };
  h.patch = (p) => {
    writes.push([name, "patch", plain(p)]);
    const out = { ...(h.value || {}) };
    for (const [k, v] of Object.entries(p)) (v === null ? delete out[k] : (out[k] = plain(v)));
    h.value = out;
    return Promise.resolve();
  };
  h.set = (v) => (writes.push([name, "set", plain(v)]), (h.value = plain(v)), Promise.resolve());
  // Compare and set, as the SDK's: the change worked out from the value as it is.
  h.update = (fn) => {
    const v = fn(plain(h.value ?? null));
    writes.push([name, "update", plain(v)]);
    h.value = plain(v);
    return Promise.resolve();
  };
  h.onChange = (cb) => h.listeners.push(cb);
  h.close = () => {};
  return h;
}

// 2026-11-10, 09:00 UTC.
export const NOW = Date.UTC(2026, 10, 10, 9);
export const D = Date.UTC(2026, 10, 10) / 864e5;
export const tick = () => new Promise((r) => setImmediate(r));

/**
 * The page with the real English pack, as a screen (`mode` panel, `surface` window, route
 * study) unless told otherwise; `study` gives the study states' first values. The files the page
 * adds itself (`added`) arrive at once, as from the disk; with `slow` they wait for arrive().
 * `shared`: study states two pages have open on one host, by name (test/support/shared-state.mjs).
 */
export function load({ mode = "panel", surface = "window", route = { name: "study", params: null }, study: given = {}, states = {}, shared = {}, width = "narrow", height = "short", slow = false } = {}) {
  // The 0.6 flow unless a test asks for the new defaults (studyPrefs given).
  const study = { studyPrefs: { say: true, mix: "classic", home: false }, ...given };
  const writes = [];
  const opened = [];
  const timers = [];
  const doc = makeDom();
  let def;
  // What the page asked the SDK to draw again (vocab.invalidate), by reason.
  const invalid = [];
  const w = { state: {}, invalidate: (reason = "view") => invalid.push(reason) };
  const all = { known: [], learning: [], daily: null, voiceHint: false, at: null, seed: 1, quiz: null, ...states };
  for (const [name, value] of Object.entries(all)) w.state[name] = handle(writes, name, value);
  const studyHandles = {};
  // The page's clock: `clock.now` moves it (past midnight, say).
  const clock = { now: NOW };
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [clock.now])); }
    static now() { return clock.now; }
  }
  const host = {
    widget: (d) => ((def = d), w),
    state: (name, o) => {
      opened.push([name, o.key ?? null]);
      studyHandles[name] = shared[name]?.handle() ?? handle(writes, name, plain(study[name] ?? o.default));
      return Promise.resolve(studyHandles[name]);
    },
    mode, surface, route, variant: "card",
    t: (s) => (typeof s === "string" ? s : s.en), locale: "en", timeZone: "UTC", size: { w: width, h: height },
    items: { on() {} }, actions: { on() {}, update() {} },
    setHeader() {}, setStatus() {}, fit() {}, openUrl: () => Promise.resolve(),
    openPanel(name, params = null) { host.route = { name, params }; host.opens.push([name, params]); },
    opens: [], closePanel() {},
    config: { patch: (p) => (host.patches.push(p), Promise.resolve()) }, patches: [],
  };
  const win = {
    URL, Intl, console, Promise, Date: FakeDate, Math, JSON, Map, Set, Number, String, Array, Object,
    setTimeout: (...a) => (timers.push(["setTimeout", a[1]]), 0), setInterval: (...a) => (timers.push(["setInterval", a[1]]), 0),
    requestAnimationFrame: (f) => (timers.push(["requestAnimationFrame"]), 0),
    // Window listeners kept (win.listeners), so a test can post the host's messages.
    listeners: {}, addEventListener(type, cb) { (win.listeners[type] ||= []).push(cb); }, getComputedStyle: () => ({ fontSize: "30px", getPropertyValue: () => "" }),
    MutationObserver: class { observe() {} }, Element: class {},
    document: doc, host,
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  // A <script> or <link> the page adds to its head (main.js loadParts; a pack is run here below,
  // so none is added): recorded, and in (a script run, its onload called) at once or, when slow,
  // at arrive().
  const added = [];
  const waiting = [];
  const land = (n) => {
    if (n.tagName === "SCRIPT") vm.runInContext(read(DIR + n.src), win, { filename: n.src });
    n.onload?.();
  };
  doc.head.append = (n) => {
    added.push(n.src || n.href);
    if (slow) waiting.push(n);
    else land(n);
  };
  const arrive = () => waiting.splice(0).forEach(land);
  for (const f of ["packs/en/pack.js", "packs/en/cefr-a1.js"]) vm.runInContext(read(DIR + f), win, { filename: f });
  for (const [f, dataset] of TAGS) {
    doc.currentScript = { dataset };
    vm.runInContext(read(DIR + f), win, { filename: f });
  }
  doc.currentScript = null;
  // The shell's context, which says what the frame is: host.mode and host.variant as they are now
  // (the SDK has set them by then). The page adds the files that frame needs.
  const context = () => {
    for (const cb of [...(win.listeners.message || [])]) cb({ source: undefined, data: { glyx: 1, event: "context", data: { mode: host.mode, variant: host.variant } } });
  };
  context();
  const run = (code) => vm.runInContext(code, win);
  const panel = doc.getElementById("panel");
  /** Loads the pack and level as render would, then draws and lets the study states open. */
  async function start(cfg = { language: "en", cefr: "a1" }) {
    // A test may have made the card another variant since load: the shell says so first.
    context();
    win.__got = await run("loadPack")(cfg);
    win.__cfg = cfg;
    win.__st = w.state;
    run("cfg = __cfg; ({ pack, lvl, words } = __got); loaded = { key: levelOf(cfg) }; byId = new Map(words.map((x) => [x.id, x])); Object.assign(st, __st); readKnown(); buildOrder();");
    await run("draw()");
    await tick();
    await tick();
  }
  const key = (k, target = doc.activeElement || doc.body, ev = {}) => {
    let prevented = false;
    for (const cb of doc.listeners.keydown || []) cb({ key: k, code: "", target, repeat: false, isComposing: false, preventDefault: () => (prevented = true), ...ev });
    return prevented;
  };
  /** A draw as the SDK makes one: render with what changed, unless the page holds it. */
  const render = (changed, config = win.__cfg) => (def.hold() ? false : (def.render({ state: w.state, config, changed }), true));
  return { win, doc, host, def, w, writes, opened, timers, run, start, panel, key, studyHandles, invalid, clock, render, added, arrive, context };
}

/** What index.html loads in every frame: [file, its data- attributes], in its order (the SDK's left out). */
const TAGS = [...read(DIR + "index.html").matchAll(/<script src="([^"]+)"([^>]*)><\/script>/g)].filter((m) => !m[1].startsWith("/_sdk/"))
  .map((m) => [m[1], Object.fromEntries([...m[2].matchAll(/data-([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))]);
/** The page's own scripts that every frame loads, in index.html's order. */
export const SCRIPTS = TAGS.map(([f]) => f);
/** What main.js adds by itself (its <script>'s data-screen and data-quiz), in the order written. */
export const PARTS = Object.fromEntries(["screen", "quiz"].map((k) => [k, (TAGS.find(([f]) => f === "main.js")[1][k] || "").split(/\s+/).filter(Boolean)]));
/** The scripts a screen runs, in order: index.html's own, then those main.js adds for it. */
export const ORDER = [...SCRIPTS, ...PARTS.screen.filter((f) => f.endsWith(".js"))];
export { DIR };
