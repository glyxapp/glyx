// A small fake DOM for the shell's tests: enough of a document for dom.js `h`, a menu, a card
// and a frame, with what a browser lays out (boxes, sizes) set by the test. New tests use it; the
// older ones keep the fakes they were written with.
//
//   const { document, window, el } = fakeDom({ width: 800, height: 600 });
//   el("button", { box: { left: 10, top: 20, width: 80, height: 24 } })   // an element with a box
//   window.fire("keydown", { key: "Escape" })                              // a window event
//
// install() puts document, the window's size and listeners on globalThis, and gives back how to
// take them off again.

/** `sel` (a compound: tag, #id, .class, [attr], [attr=v], [attr^=v], :not(:disabled)) on one element. */
function matchesOne(node, sel) {
  let rest = sel.trim();
  const tag = rest.match(/^[a-zA-Z][\w-]*/)?.[0];
  if (tag) {
    if (node.tagName !== tag.toUpperCase()) return false;
    rest = rest.slice(tag.length);
  }
  for (const [part] of rest.matchAll(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|:not\(:disabled\)|:disabled/g)) {
    if (part[0] === "#" && node.id !== part.slice(1)) return false;
    if (part[0] === "." && !node.classList.contains(part.slice(1))) return false;
    if (part === ":not(:disabled)" && node.disabled) return false;
    if (part === ":disabled" && !node.disabled) return false;
    if (part[0] === "[") {
      const [, name, op, value] = part.match(/^\[([\w-]+)(?:([\^]?=)"?([^"\]]*)"?)?\]$/) || [];
      const has = node.getAttribute(name);
      if (has == null) return false;
      if (op === "=" && has !== value) return false;
      if (op === "^=" && !has.startsWith(value)) return false;
    }
  }
  return true;
}

/** `sel`: alternatives split by commas, each a chain of compounds split by spaces (descendants). */
function matches(node, sel) {
  return sel.split(",").some((alt) => {
    const chain = alt.trim().split(/\s+/);
    if (!matchesOne(node, chain.at(-1))) return false;
    let up = node.parentNode;
    for (let i = chain.length - 2; i >= 0; i--) {
      while (up && !matchesOne(up, chain[i])) up = up.parentNode;
      if (!up) return false;
      up = up.parentNode;
    }
    return true;
  });
}

/** `layout(node)`: the box ({ left, top, width, height }, any of them) of an element the code under test made itself. */
export function fakeDom({ width = 1000, height = 700, layout = null } = {}) {
  const target = () => {
    const own = [];
    return {
      own,
      addEventListener: (type, fn, opts) => own.push([type, fn, opts]),
      removeEventListener: (type, fn) => {
        const i = own.findIndex(([t, f]) => t === type && f === fn);
        if (i >= 0) own.splice(i, 1);
      },
      /** Calls the listeners of `type` with `event` (given its type, and stubs for what a handler calls). */
      fire(type, event = {}) {
        const e = { type, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {}, ...event };
        for (const [t, fn] of [...own]) if (t === type) fn(e);
        // A handler set as a property (`input.oninput = …`), as a browser calls it too.
        if (typeof this?.[`on${type}`] === "function") this[`on${type}`](e);
        return e;
      },
    };
  };

  const document = { activeElement: null, ...target() };

  class Node {
    constructor(tag) {
      Object.assign(this, target());
      this.tagName = String(tag).toUpperCase();
      this.childNodes = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.style = { setProperty: (k, v) => (this.style[k] = v), getPropertyValue: (k) => this.style[k] ?? "", removeProperty: (k) => delete this.style[k] };
      /** What the browser would lay out: set by the test. */
      this.box = { left: 0, top: 0, width: 0, height: 0 };
      const node = this;
      this.classList = {
        contains: (c) => node.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => node.classList.contains(c) || node.setAttribute("class", `${node.className} ${c}`.trim())),
        remove: (...cs) => node.setAttribute("class", node.className.split(/\s+/).filter((c) => !cs.includes(c)).join(" ")),
        toggle: (c, on = !node.classList.contains(c)) => (on ? node.classList.add(c) : node.classList.remove(c), on),
      };
      this.dataset = new Proxy({}, {
        get: (_, k) => node.attrs.get(`data-${String(k).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`),
        set: (_, k, v) => (node.attrs.set(`data-${String(k).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`, String(v)), true),
        deleteProperty: (_, k) => (node.attrs.delete(`data-${String(k).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`), true),
      });
    }
    get className() { return this.attrs.get("class") ?? ""; }
    set className(v) { this.setAttribute("class", v); }
    get id() { return this.attrs.get("id") ?? ""; }
    set id(v) { this.setAttribute("id", v); }
    /** An input's kind, as a browser reflects it ("text" when none is given). */
    get type() { return this.attrs.get("type") ?? (this.tagName === "INPUT" ? "text" : undefined); }
    get hidden() { return this.attrs.has("hidden"); }
    set hidden(on) { on ? this.attrs.set("hidden", "") : this.attrs.delete("hidden"); }
    get disabled() { return this.attrs.has("disabled"); }
    set disabled(on) { on ? this.attrs.set("disabled", "") : this.attrs.delete("disabled"); }
    get children() { return this.childNodes.filter((c) => c instanceof Node); }
    get firstChild() { return this.childNodes[0] ?? null; }
    get childElementCount() { return this.children.length; }
    get isConnected() { return this === document.body || !!this.parentNode?.isConnected; }
    get textContent() { return this.childNodes.map((c) => (c instanceof Node ? c.textContent : String(c))).join(""); }
    set textContent(v) { this.replaceChildren(...(v === "" ? [] : [String(v)])); }
    get offsetWidth() { return this.getBoundingClientRect().width; }
    /** As laid out: `layout` may draw it elsewhere (a transform). */
    get offsetTop() { return this.box.top; }
    get offsetHeight() { return this.getBoundingClientRect().height; }
    getBoundingClientRect() {
      const { left, top, width, height } = { ...this.box, ...layout?.(this) };
      return { left, top, width, height, right: left + width, bottom: top + height };
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    toggleAttribute(k, on = !this.attrs.has(k)) { on ? this.attrs.set(k, "") : this.attrs.delete(k); return on; }
    append(...nodes) {
      for (const n of nodes) {
        if (n instanceof Node) (n.remove(), (n.parentNode = this));
        this.childNodes.push(n);
      }
    }
    remove() {
      const list = this.parentNode?.childNodes;
      if (list?.includes(this)) list.splice(list.indexOf(this), 1);
      this.parentNode = null;
    }
    prepend(...nodes) {
      this.replaceChildren(...nodes, ...this.childNodes);
    }
    /** Puts `node` right before this one in its parent. */
    before(node) {
      const up = this.parentNode;
      if (!up) return;
      node.remove();
      up.childNodes.splice(up.childNodes.indexOf(this), 0, node);
      node.parentNode = up;
    }
    /** Puts `node` right after this one in its parent. */
    after(node) {
      const up = this.parentNode;
      if (!up) return;
      node.remove();
      up.childNodes.splice(up.childNodes.indexOf(this) + 1, 0, node);
      node.parentNode = up;
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.childNodes = [];
      this.append(...nodes);
    }
    replaceWith(node) {
      const list = this.parentNode?.childNodes;
      if (!list) return;
      node.remove?.();
      list[list.indexOf(this)] = node;
      node.parentNode = this.parentNode;
      this.parentNode = null;
    }
    contains(node) {
      for (let n = node; n; n = n.parentNode) if (n === this) return true;
      return false;
    }
    closest(sel) {
      for (let n = this; n; n = n.parentNode) if (matches(n, sel)) return n;
      return null;
    }
    matches(sel) { return matches(this, sel); }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => n.children.forEach((c) => (matches(c, sel) && out.push(c), walk(c)));
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    focus() { if (this.isConnected) document.activeElement = this; }
    /** A text box's: what was typed, else its value attribute. */
    get value() { return this.typed ?? this.attrs.get("value") ?? ""; }
    set value(v) { this.typed = String(v); }
    select() {}
    scrollIntoView() {}
    click() { this.fire("click", { target: this }); }
  }

  document.body = new Node("body");
  document.documentElement = new Node("html");
  document.createElement = (tag) => new Node(tag);
  document.createElementNS = (_, tag) => new Node(tag);
  document.querySelector = (sel) => document.body.querySelector(sel);
  document.querySelectorAll = (sel) => document.body.querySelectorAll(sel);
  document.getElementById = (id) => document.body.querySelector(`#${id}`);

  const window = { innerWidth: width, innerHeight: height, ...target() };

  /** An element with `attrs` (`box`: what it measures; `on*`: listeners) and children. */
  function el(tag, { box, ...attrs } = {}, ...children) {
    const n = new Node(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    if (box) Object.assign(n.box, box);
    n.append(...children);
    return n;
  }

  /** Puts the document and the window's size and listeners on globalThis; returns how to take them off. */
  function install() {
    const names = ["document", "innerWidth", "innerHeight", "addEventListener", "removeEventListener"];
    const before = names.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    Object.defineProperty(globalThis, "document", { value: document, configurable: true, writable: true });
    for (const k of ["innerWidth", "innerHeight"]) Object.defineProperty(globalThis, k, { get: () => window[k], configurable: true });
    for (const k of ["addEventListener", "removeEventListener"]) Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
    return () => before.forEach(([k, d]) => (d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k]));
  }

  return { document, window, el, install };
}
