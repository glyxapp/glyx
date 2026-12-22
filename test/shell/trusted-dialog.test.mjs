// node --test test/shell/trusted-dialog.test.mjs
// While a trusted dialog is open (a question, an import, a permission: dialog.js modal), a
// package's skin is off, so its CSS cannot hide a warning or relabel a button; and ask() links its
// question to the dialog for screen readers. The banner of a first start whose glyx.yml is broken
// says so, with Open glyx.yml and Restore last backup, not "the previous config is still active".
import test from "node:test";
import assert from "node:assert/strict";

const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], parent: null, hidden: false, listeners: {},
    setAttribute(k, v) {
      n.attrs[k] = String(v);
    },
    getAttribute: (k) => n.attrs[k] ?? null,
    addEventListener(t, f) {
      (n.listeners[t] ||= []).push(f);
    },
    appendChild(x) {
      n.append(x);
      return x;
    },
    append(...c) {
      for (const x of c) {
        if (x && typeof x === "object") x.parent = n;
        n.children.push(x);
      }
    },
    insertBefore(x, ref) {
      x.parent = n;
      n.children.splice(Math.max(0, n.children.indexOf(ref)), 0, x);
    },
    isConnected: true,
    replaceChildren(...c) {
      n.children = [];
      n.append(...c);
    },
    remove() {
      if (n.parent) n.parent.children = n.parent.children.filter((x) => x !== n);
    },
    focus() {},
    contains: () => false,
    closest: (sel) => (sel === ".modal" ? up(n, "modal") : null),
    querySelector: () => null,
    classList: { toggle() {}, add() {}, remove() {} },
  };
  Object.defineProperty(n, "textContent", { get: () => n.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("") });
  return n;
};
const up = (n, cls) => {
  for (let x = n; x; x = x.parent) if (x.attrs?.class === cls) return x;
  return null;
};
const win = node("div");
const banner = node("div");
const styles = [{ disabled: false }, { disabled: false }];
const rootAttrs = new Set();
// A dialog listens on the window for a key pressed with the focus on nothing (dom.js trapFocus).
globalThis.addEventListener = () => {};
globalThis.document = {
  createElement: node,
  createElementNS: (ns, tag) => node(tag),
  getElementById: (id) => (id === "banner" ? banner : win),
  activeElement: null,
  querySelector: () => null,
  querySelectorAll: (sel) => (sel === "style[data-package-skin]" ? styles : []),
  documentElement: { toggleAttribute: (k, on) => (on ? rootAttrs.add(k) : rootAttrs.delete(k)), hasAttribute: (k) => rootAttrs.has(k) },
};

const { modal, ask, withSkins, lazy } = await import("../../src/dialog.js");
const { renderBanner } = await import("../../src/banner.js");

test("a package's skin is off while a trusted dialog is open, back once the last one closes", () => {
  const close1 = modal("One", () => {});
  assert.deepEqual(styles.map((s) => s.disabled), [true, true]);
  assert.ok(rootAttrs.has("data-trusted-dialog"), "a skin loaded meanwhile starts off too");
  const close2 = modal("Two", () => {});
  close1();
  assert.deepEqual(styles.map((s) => s.disabled), [true, true], "one is still open");
  close2();
  close2();
  assert.deepEqual(styles.map((s) => s.disabled), [false, false]);
  assert.ok(!rootAttrs.has("data-trusted-dialog"));
});

test("a skin's tokens are read with it on while a trusted dialog has it off (theme pushes stay the skin's)", () => {
  assert.equal(withSkins(() => "plain"), "plain");
  const close = modal("Q", () => {});
  const seen = withSkins(() => styles.map((s) => s.disabled));
  assert.deepEqual(seen, [false, false], "on while read");
  assert.deepEqual(styles.map((s) => s.disabled), [true, true], "off again at once");
  close();
  assert.deepEqual(styles.map((s) => s.disabled), [false, false]);
});

test("a dialog whose content throws does not leave the skin off", () => {
  assert.throws(() => modal("Broken", () => {
    throw new Error("bad fill");
  }), /bad fill/);
  assert.deepEqual(styles.map((s) => s.disabled), [false, false]);
  assert.ok(!rootAttrs.has("data-trusted-dialog"));
});

test("a screen loaded when first used is tried again after its import failed", async () => {
  let calls = 0;
  const get = lazy(() => (++calls === 1 ? Promise.reject(new Error("gone")) : Promise.resolve({ ok: 1 })));
  const first = get();
  let settled = false;
  first.then(() => (settled = true), () => (settled = true));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(settled, false, "the caller's promise never settles: nothing half loaded runs, no unhandled rejection");
  assert.equal(get.loaded(), null);
  assert.deepEqual(await get(), { ok: 1 });
  assert.equal(calls, 2);
  assert.ok(win.children.some((c) => c.attrs?.class === "toasts"), "said in a toast");
});

test("ask() says its question as the dialog's description", () => {
  ask("Delete it?", [["Delete", "danger", true]]);
  const box = win.children.find((c) => c.attrs?.class === "modal");
  const id = box.attrs["aria-describedby"];
  assert.ok(id);
  const p = box.children[1].children.find((c) => c.attrs?.id === id);
  assert.equal(p.textContent, "Delete it?");
  box.listeners.keydown.forEach((f) => f({ key: "Escape" }));
});

test("a broken glyx.yml at the first start is said as such, with Open glyx.yml and Restore last backup", async () => {
  const invoked = [];
  let plan = null;
  const env = { invoke: async (cmd, a) => (invoked.push([cmd, a]), cmd === "settings_backups" ? [{ name: "glyx.yml.bak" }] : cmd === "config_repair_plan" ? plan : null), notify() {} };
  renderBanner({ error: "line 3: bad indent", warnings: [] }, env);
  await new Promise((r) => setTimeout(r));
  const text = banner.textContent;
  assert.match(text, /glyx\.yml has an error, so Glyx started without it/);
  assert.doesNotMatch(text, /previous config/);
  const buttons = banner.children[0].children[1].children;
  assert.deepEqual(buttons.map((b) => b.textContent), ["Open glyx.yml", "Restore last backup"]);
  buttons[0].listeners.click[0]();
  assert.deepEqual(invoked.at(-1), ["config_open", undefined]);
  // Once a good config ran, a later error keeps it running, and says so; when the host can tell
  // which part of the file stops it (settings/repair.rs), that part can be taken out.
  renderBanner({ error: null, warnings: [] }, env);
  plan = { rev: "r", path: "/window/opacity", field: "window.opacity", value: 5, widget: null };
  renderBanner({ error: "window.opacity must be between 0.2 and 1.0", warnings: [] }, env);
  await new Promise((r) => setTimeout(r));
  assert.match(banner.textContent, /the previous config is still active/);
  const row = banner.children[0].children[1].children;
  assert.deepEqual(row.map((b) => b.textContent), ["Open glyx.yml", "Remove the broken part", "Restore last backup"]);
  assert.equal(row[1].attrs.title, "window.opacity: 5");
});
