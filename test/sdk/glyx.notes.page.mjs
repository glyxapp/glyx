// The Notes page in a bare VM for the tests (glyx.notes*.test.mjs): the scripts index.html loads
// (md.js, strings.js, store.js, main.js, quick.js, share.js) and, for a screen, those main.js adds
// then (index.html data-screen: fmt.js, editor.js, commands.js, panels.js, screen.js, send.js, run
// as the page asks for them), over a small DOM, with a host
// whose states keep what is written (a map's entries set whole, as the host does) and record it,
// its timers recorded and fired by hand and its clock pinned at 2026-11-10 09:00 UTC. The DOM has
// no layout, so the editor is its plain textarea here; the coloured layer is tried in the harness.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const DIR = "../../plugins/glyx.notes/";
const manifest = JSON.parse(read(`${DIR}manifest.json`));
const HTML = read(`${DIR}index.html`);
// What index.html loads in every frame: [file, its data- attributes], in its order (the SDK aside).
const TAGS = [...HTML.matchAll(/<script src="([^"]+)"([^>]*)><\/script>/g)].filter((m) => !m[1].startsWith("/_sdk/"))
  .map((m) => [m[1], Object.fromEntries([...m[2].matchAll(/data-([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]))]);
const EAGER = TAGS.map(([f]) => f);
// What main.js adds for a screen alone (its <script>'s data-screen): a stylesheet, then the scripts.
const SCREEN = (TAGS.find(([f]) => f === "main.js")[1].screen || "").split(/\s+/).filter(Boolean);
// Every script of the page.
const FILES = [...EAGER, ...SCREEN.filter((f) => f.endsWith(".js"))];
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => {
  for (let i = 0; i < 12; i++) await tick();
};

/**
 * A DOM just large enough for the page: elements with children, classes, attributes (dataset
 * among them, as a browser keeps it), text, listeners, focus, a text field's value and selection,
 * and querySelector over simple selectors. The elements with an id in index.html are there, with
 * their tags, before the page runs. Focus behaves as WebView2's does where the page depends on it:
 * a hidden element (or one inside one) takes none, nor does a part of the screen while #screen is
 * aria-busy (its CSS hides .sc then), and taking an element out of the page (replaceChildren, even
 * to put it back) drops its focus to the body.
 */
function makeDom() {
  const ids = new Map();
  // `away`: its window is not the one in front (the field keeps activeElement then, as WebView2's does).
  const doc = { activeElement: null, listeners: {}, visibilityState: "visible", away: false, hasFocus: () => !doc.away };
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
  const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  function elem(tag) {
    const cls = new Set();
    const attrs = {};
    let value = "";
    const n = {
      nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentNode: null, handlers: {}, hidden: false, disabled: false, readOnly: false,
      selectionStart: 0, selectionEnd: 0, scrollTop: 0, title: "", placeholder: "",
      dataset: new Proxy({}, {
        set(t, k, v) { t[k] = String(v); attrs[`data-${kebab(k)}`] = String(v); return true; },
        deleteProperty(t, k) { delete t[k]; delete attrs[`data-${kebab(k)}`]; return true; },
      }),
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      get children() { return this.childNodes.filter((c) => c.nodeType === 1); },
      get firstChild() { return this.childNodes[0] || null; },
      get className() { return [...cls].join(" "); },
      set className(v) { cls.clear(); for (const k of String(v).split(/\s+/).filter(Boolean)) cls.add(k); },
      classList: { add: (...k) => k.forEach((x) => cls.add(x)), remove: (...k) => k.forEach((x) => cls.delete(x)), contains: (k) => cls.has(k), toggle: (k, on = !cls.has(k)) => (on ? cls.add(k) : cls.delete(k), on) },
      get id() { return attrs.id || ""; },
      set id(v) { attrs.id = v; ids.set(v, n); },
      // A field's value: setting it puts the caret at the end, as a browser does.
      get value() { return value; },
      set value(v) { value = String(v ?? ""); n.selectionStart = n.selectionEnd = value.length; },
      setSelectionRange(a, b) { n.selectionStart = a; n.selectionEnd = b; },
      setRangeText(text, a, b, mode) {
        value = value.slice(0, a) + text + value.slice(b);
        n.selectionStart = n.selectionEnd = mode === "end" ? a + text.length : a;
      },
      select() { n.selectionStart = 0; n.selectionEnd = value.length; },
      get textContent() { return this.childNodes.map((c) => c.textContent).join(""); },
      set textContent(v) { this.replaceChildren(...(v === "" || v == null ? [] : [String(v)])); },
      set innerHTML(v) { throw new Error("innerHTML"); },
      append(...xs) {
        for (const x of xs) {
          const c = typeof x === "object" && x ? x : textNode(String(x));
          c.parentNode?.childNodes && c.parentNode !== n && c.parentNode.childNodes.splice(c.parentNode.childNodes.indexOf(c), 1);
          if (c.parentNode === n) n.childNodes.splice(n.childNodes.indexOf(c), 1);
          c.parentNode = n;
          n.childNodes.push(c);
        }
      },
      replaceChildren(...xs) {
        if (n.childNodes.some((c) => c.nodeType === 1 && c.contains(doc.activeElement))) doc.activeElement = doc.body;
        for (const c of n.childNodes) c.parentNode = null;
        n.childNodes = [];
        n.append(...xs);
      },
      setAttribute(k, v) { attrs[k] = String(v); if (k === "id") ids.set(String(v), n); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => void delete attrs[k],
      hasAttribute: (k) => k in attrs,
      toggleAttribute(k, on = !(k in attrs)) { if (on) attrs[k] = ""; else delete attrs[k]; return on; },
      addEventListener(type, cb) { (n.handlers[type] ||= []).push(cb); },
      focus() {
        let top = n;
        for (let at = n; at; at = at.parentNode) {
          if (at.hidden) return;
          top = at;
        }
        if (/^sc(-|$)/.test(top.id) && ids.get("screen")?.getAttribute("aria-busy") === "true") return;
        doc.activeElement = n;
      },
      blur() { if (doc.activeElement === n) doc.activeElement = null; },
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
      all() { return n.querySelectorAll("*"); },
    };
    return n;
  }
  Object.assign(doc, {
    documentElement: elem("html"), body: elem("body"), head: elem("head"),
    createElement: elem, createTextNode: textNode,
    getElementById(id) {
      if (!ids.has(id)) elem("div").id = id;
      return ids.get(id);
    },
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener(type, cb) { (doc.listeners[type] ||= []).push(cb); },
  });
  for (const m of HTML.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)) elem(m[1]).id = m[2];
  doc.getElementById("screen").setAttribute("aria-busy", /<main id="screen" aria-busy="(\w+)"/.exec(HTML)?.[1] ?? "false");
  // sc-new's words are in a span of its own, beside its icon.
  doc.getElementById("sc-new").append(elem("span"));
  return doc;
}

// 2026-11-10, 09:00 UTC.
const NOW = Date.UTC(2026, 10, 10, 9);
const DAY = 864e5;
const INDEX = {
  a: { title: "", head: "Shopping", at: NOW - 3600e3, made: NOW - DAY, pin: 0 },
  b: { title: "Ideas", head: "x", at: NOW - 7200e3, made: NOW - DAY, pin: 0 },
  c: { title: "", head: "Ghi chú họp", at: NOW - 60e3, made: NOW - DAY, pin: 0 },
};
const TEXTS = { a: "# Shopping\n- milk\n- [ ] eggs", b: "x\nmore words here", c: "Ghi chú họp\nđồ ăn" };

/**
 * The page as a card or (mode "panel") the screen on `surface`, with the index `index`, the
 * notes' texts `texts` and the screen's options `prefs` stored, the widget's options `config`.
 * The files the page adds itself (rec.added) arrive at once, as from the disk; with `slow` they
 * wait for page.arrive().
 */
function load({ mode = "card", surface = null, index = INDEX, texts = TEXTS, prefs = { last: null, preview: false }, config = {}, width = 1200, locale = "en-US", timeZone = "UTC", slow = false } = {}) {
  const clock = { now: NOW };
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [clock.now])); }
    static now() { return clock.now; }
  }
  const doc = makeDom();
  const rec = { writes: [], toasts: [], closed: 0, opened: [], apps: [], clip: [], invalid: [], timers: [], released: [], runs: [], cards: [], shares: [], added: [], status: [] };
  // What the page sets: its later answer (toast), whether writes wait (gated) or fail (failing).
  const ctl = { toast: () => Promise.resolve(false), gated: false, later: [], failing: null };
  const stored = new Map([["notes", plain(index)], ["prefs", plain(prefs)]]);
  for (const [id, text] of Object.entries(texts)) stored.set(`note:${id}`, { text, at: (index[id]?.at ?? NOW - DAY) });
  const handles = new Map();
  // Each key's revision, raised by every write that went through (a state's `rev`).
  const revs = new Map();
  const bump = (key) => revs.set(key, (revs.get(key) || 0) + 1);
  function handle(key, start, map = false) {
    const h = { listeners: new Set(), closed: false, key, map, start };
    Object.defineProperty(h, "value", { get: () => plain(stored.has(key) ? stored.get(key) : start) });
    Object.defineProperty(h, "rev", { get: () => revs.get(key) || 0 });
    h.get = async () => h.value;
    const write = (op, arg, apply) => {
      rec.writes.push([key, op, plain(arg)]);
      const code = ctl.failing?.(key, op, arg);
      if (code) return Promise.reject(Object.assign(new Error(code), { code }));
      apply();
      bump(key);
      return ctl.gated ? new Promise((r) => ctl.later.push(r)) : Promise.resolve();
    };
    h.set = (v) => write("set", v, () => stored.set(key, plain(v)));
    // A map's entries are set whole, or deleted by null (host write.rs patch_map).
    h.patch = (p) => write("patch", p, () => {
      const out = { ...(stored.get(key) ?? start) };
      for (const [k, v] of Object.entries(p)) if (v === null) delete out[k]; else out[k] = map ? plain(v) : v;
      stored.set(key, out);
    });
    h.delete = () => write("delete", null, () => stored.delete(key));
    // A compare-and-set as the SDK's update: `fn` of the value stored now, saved and shown to
    // this handle's listeners (the SDK's stateShown "self"); ctl.casConflicts makes the first
    // tries meet another page's write (ctl.onCas runs then). With ctl.casGated the answer of one
    // that went through waits for page.release(), as a gated write's does.
    h.update = async (fn) => {
      for (let tries = 1; ; tries++) {
        const next = fn(plain(stored.has(key) ? stored.get(key) : start));
        rec.writes.push([key, "cas", plain(next)]);
        if (ctl.casConflicts > 0) {
          ctl.casConflicts--;
          ctl.onCas?.(key);
          if (tries < 5) continue;
          throw Object.assign(new Error("CONFLICT"), { code: "CONFLICT" });
        }
        const code = ctl.failing?.(key, "cas", next);
        if (code) throw Object.assign(new Error(code), { code });
        stored.set(key, plain(next));
        bump(key);
        if (ctl.casGated) await new Promise((r) => ctl.later.push(r));
        for (const cb of [...h.listeners]) cb(plain(next), { by: "self" });
        return;
      }
    };
    h.onChange = (cb) => (h.listeners.add(cb), () => h.listeners.delete(cb));
    h.close = () => { h.closed = true; h.listeners.clear(); rec.released.push(key); };
    (handles.get(key) || handles.set(key, []).get(key)).push(h);
    return h;
  }
  const w = { state: { notes: handle("notes", {}, true), prefs: handle("prefs", { last: null, preview: false }) }, invalidate: (r) => rec.invalid.push(r) };
  let def;
  const actions = {};
  const commands = {};
  const host = {
    mode, surface, locale, timeZone,
    t: (s) => (typeof s === "string" ? s : s[locale.slice(0, 2)] ?? s.en),
    widget: (d) => ((def = d), w),
    state: (name, o) => {
      rec.opened.push(o.key ?? name);
      return Promise.resolve(handle(o.key ?? name, o.default));
    },
    // Several writes kept all or none, as the host's state.write: a compare-and-set meets
    // ctl.casConflicts (another page wrote first) or a revision moved on; ctl.failing refuses one.
    // Recorded as the single writes are, each in its order.
    states: {
      async write(list) {
        for (const w of list) rec.writes.push([w.state.key, "cas" in w ? "cas" : "patch" in w ? "patch" : "set" in w ? "set" : "delete", plain(w.cas ?? w.patch ?? w.set ?? null)]);
        rec.together = (rec.together || 0) + 1;
        for (const w of list) {
          if (!("cas" in w)) continue;
          if (ctl.casConflicts > 0) {
            ctl.casConflicts--;
            ctl.onCas?.(w.state.key);
            throw Object.assign(new Error("CONFLICT"), { code: "CONFLICT" });
          }
          if (w.rev !== w.state.rev) throw Object.assign(new Error("CONFLICT"), { code: "CONFLICT" });
        }
        for (const w of list) {
          const op = "cas" in w ? "cas" : "patch" in w ? "patch" : "set" in w ? "set" : "delete";
          const code = ctl.failing?.(w.state.key, op, w.cas ?? w.patch ?? w.set);
          if (code) throw Object.assign(new Error(code), { code });
        }
        for (const w of list) {
          const { key, start, map } = w.state;
          if ("cas" in w || "set" in w) stored.set(key, plain(w.cas ?? w.set));
          else if ("patch" in w) {
            const out = { ...(stored.get(key) ?? start) };
            for (const [k, v] of Object.entries(w.patch)) if (v === null) delete out[k]; else out[k] = map ? plain(v) : v;
            stored.set(key, out);
          } else stored.delete(key);
          bump(key);
        }
        if (ctl.casGated || ctl.gated) await new Promise((r) => ctl.later.push(r));
        for (const w of list) if ("cas" in w) for (const cb of [...w.state.listeners]) cb(plain(w.cas), { by: "self" });
      },
    },
    actions: { on: (id, fn) => (actions[id] = fn) },
    // Another package's command (host.commands.run): recorded, answered by ctl.run when set, else
    // as the host answers one that went through ({ name, title } of the widget that ran it).
    commands: {
      on: (id, fn) => (commands[id] = fn),
      run: (plugin, id, text) => {
        rec.runs.push([plugin, id, text]);
        if (ctl.run) return ctl.run(plugin, id, text);
        const name = { "glyx.todo": "To-do", "glyx.calendar": "Lịch âm" }[plugin] || plugin;
        return Promise.resolve({ name, title: name });
      },
    },
    setHeader() {},
    setStatus: (...a) => rec.status.push(a),
    toast: (text, opts) => (rec.toasts.push([text, opts?.action ?? null]), ctl.toast(text)),
    closePanel: () => rec.closed++,
    openApp: (s) => rec.apps.push(s ?? null),
    // A card of Notes put on a page (host.addCard): recorded with what was saved by then, answered
    // by ctl.addCard when set, else as when the user added it.
    addCard: (o) => {
      rec.cards.push({ ...plain(o), saved: plain(stored.get(`note:${o?.config?.name}`)?.text) });
      return ctl.addCard ? ctl.addCard(o) : Promise.resolve({ added: true, id: "notes-2" });
    },
    clipboard: { write: (t) => (rec.clip.push(t), Promise.resolve()) },
    // What it shares with an assistant (host.share): recorded.
    share: (lines, o) => rec.shares.push({ lines: plain(lines), texts: plain(o?.texts ?? null) }),
  };
  // Timers are recorded, not run: a test fires them by hand.
  const setTimeout = (fn, ms) => rec.timers.push({ fn, ms, live: true });
  const clearTimeout = (id) => rec.timers[id - 1] && (rec.timers[id - 1].live = false);
  const winL = {};
  const win = {
    URL, Intl, console, Promise, Map, Set, Math, JSON, Object, Array, String, Number, Date: FakeDate,
    document: doc, host, setTimeout, clearTimeout, parent: {}, innerWidth: width,
    addEventListener: (type, cb) => (winL[type] ||= []).push(cb),
  };
  win.window = win;
  win.globalThis = win;
  vm.createContext(hostHelpers(win));
  // A <link> or <script> the page adds to its head (main.js loadScreen): recorded, and in (a script
  // run, its onload called) at once or, when slow, at page.arrive().
  const waiting = [];
  const arrive = (n) => {
    if (n.tagName === "SCRIPT") vm.runInContext(read(`${DIR}${n.src}`), win, { filename: n.src });
    n.onload?.();
  };
  doc.head.append = (n) => {
    rec.added.push(n.src || n.href);
    if (slow) waiting.push(n);
    else arrive(n);
  };
  for (const [f, dataset] of TAGS) {
    doc.currentScript = { dataset };
    vm.runInContext(read(`${DIR}${f}`), win, { filename: f });
  }
  doc.currentScript = null;
  // The shell's first context, which says what the page is (the SDK's host.mode is set by then).
  for (const cb of [...(winL.message || [])]) cb({ source: win.parent, data: { glyx: 1, event: "context", data: { mode } } });
  const run = (code) => vm.runInContext(code, win);
  const $ = (id) => doc.getElementById(id);
  let drawn = false;
  const page = {
    def, host, rec, ctl, w, doc, win, winL, clock, stored, handles, actions, commands, run, $,
    // The screen's module: null in a card, and in a screen until its files are in.
    get S() { return run("typeof NotesScreen === 'undefined' ? null : NotesScreen"); },
    Md: run("NotesMd"), St: run("Store"),
    /** The files a slow page waits for come in, in the order asked for. */
    arrive: () => waiting.splice(0).forEach(arrive),
    config: { name: "", mono: false, ...config },
    render(changed = ["init"]) {
      def.render({ state: w.state, config: page.config, changed, first: !drawn });
      drawn = true;
    },
    /** Fires the screen's delegated listeners of `type` at `target`. */
    fire(type, target) {
      for (const cb of $("screen").handlers[type] || []) cb({ target, preventDefault() {} });
    },
    key(key, more = {}) {
      const e = { key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false, target: doc.activeElement || doc.body, prevented: false, preventDefault() { this.prevented = true; }, ...more };
      page.S.onKey(e);
      return e;
    },
    /** Types `text` into the screen's note (all of it, as a paste would leave it). */
    type(text) {
      $("sc-pad").value = text;
      page.fire("input", $("sc-pad"));
    },
    /** Fires the live timers of `ms` (all when not given). */
    timers(ms) {
      for (const t of rec.timers.slice()) if (t.live && (ms == null || t.ms === ms)) { t.live = false; t.fn(); }
    },
    live: () => rec.timers.filter((t) => t.live).map((t) => t.ms),
    /** What was sent as note `id`'s text: a writer's compare-and-sets, and the plain write of a page closing. */
    sets: (id) => rec.writes.filter(([k, op]) => k === `note:${id}` && (op === "cas" || op === "set")).map(([, , v]) => v),
    entry: (id) => plain(stored.get("notes")?.[id]),
    /** Another page's change of `key`, as the SDK tells the page's handles. */
    remote(key, value) {
      stored.set(key, plain(value));
      for (const h of handles.get(key) || []) for (const cb of h.listeners) cb(plain(value), { by: "widget" });
    },
    release: () => ctl.later.splice(0).forEach((r) => r()),
  };
  return page;
}

/** The list's note rows (not its date headers), and their ids. */
const noteRows = ($) => $("sc-rows").children.filter((r) => r.dataset.id);
const rowIds = ($) => noteRows($).map((r) => r.dataset.id);

/** The screen on the dashboard (or `surface`), drawn and its note loaded. */
async function screen(opts = {}) {
  const page = load({ mode: "panel", surface: "page", ...opts });
  page.render();
  await settle();
  return page;
}

export { read, DIR, manifest, HTML, FILES, EAGER, SCREEN, plain, tick, settle, makeDom, NOW, DAY, INDEX, TEXTS, load, noteRows, rowIds, screen };
