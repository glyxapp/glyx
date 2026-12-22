// The page of the pet's window on the desktop (pet_window.rs, docs/extension-kinds.md §4.2). It
// holds the pet's page in a sandboxed frame over the whole window, which is clear and lets the
// pointer through to the desktop until it is on what the pet draws. The frame's messages go to the
// main window (pet.js desktopSurface), which answers them as the pet's, and what the main window
// sends (load, its posts, a menu) comes back here. Only the pointer is handled here, as the
// dashboard's stage does it (pet.js stageSurface): the window hears where it is from the host
// (`glyx:pet-cursor`, while it lets it through), tests it against the page's hit areas
// (host.pet.hit) or asks a page with the "cursor" permission ("probe"), and takes the pointer
// while it is on the pet; the page says when it leaves ("hit" false).
// This page has events and pet_through only (capabilities/pet.json); the frame has an opaque
// origin and no IPC.

const { emitTo, listen } = window.__TAURI__.event;
const { invoke } = window.__TAURI__.core;

let frame = null;
/** Which main window's pet the frame is (desktopSurface's key), and its address. */
let key = "";
let src = "";
/** Whether the page has the "cursor" permission: it is asked, not told, where the pointer is. */
let cursor = false;
/** The page's hit areas (host.pet.hit), in window px. */
let rects = [];
let through = true;
let seq = 0;
/** The open right-click menu, while the window takes every press to close it. */
let menuEl = null;

const up = (d) => emitTo("main", "glyx:pet", { ...d, size: [innerWidth, innerHeight] });
addEventListener("error", (e) => up({ type: "log", message: `error: ${e.message} (${e.filename}:${e.lineno})` }));

/** Lets the pointer through to the desktop (`on`), or takes it. */
function letThrough(on, force = false) {
  if (on === through && !force) return;
  through = on;
  invoke("pet_through", { on }).catch(() => {});
}
// The window keeps what a page before this one left it at (this page loaded again): through.
letThrough(true, true);

function load(d) {
  cursor = !!d.cursor;
  // The same page of the same main window: already there (its "load" comes twice when the window
  // is new, once on hello and once on opening).
  if (frame && d.key === key && d.src === src) return;
  key = String(d.key || "");
  src = String(d.src || "");
  rects = [];
  closeMenu();
  letThrough(true);
  if (!frame) {
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("allowtransparency", "true");
    document.body.append(frame);
  }
  frame.hidden = false;
  frame.title = String(d.title || "Pet");
  frame.src = src;
}

/** Its right-click menu at (x, y): the main window's items, each picked by its index. */
function openMenu(items, x, y) {
  closeMenu();
  const box = document.createElement("div");
  box.className = "cmenu";
  box.setAttribute("role", "menu");
  items.forEach((it, i) => {
    if (!it) return void box.append(document.createElement("hr"));
    const b = document.createElement("button");
    b.type = "button";
    // A toggle: checked or not, as the option it is bound to.
    b.setAttribute("role", typeof it.checked === "boolean" ? "menuitemcheckbox" : "menuitem");
    if (typeof it.checked === "boolean") b.setAttribute("aria-checked", String(it.checked));
    b.textContent = String(it.label || "");
    b.onclick = () => (closeMenu(), up({ type: "pick", i }));
    box.append(b);
  });
  document.body.append(box);
  const r = box.getBoundingClientRect();
  box.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  box.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  menuEl = box;
  // Every press takes the pointer while it is open: one outside closes it.
  letThrough(false);
}
function closeMenu() {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  letThrough(true);
}
addEventListener("pointerdown", (e) => menuEl && !menuEl.contains(e.target) && closeMenu(), true);
addEventListener("blur", closeMenu);

await listen("glyx:pet-host", (e) => {
  const d = e.payload || {};
  if (d.type === "load") return load(d);
  if (d.type === "post" && frame?.contentWindow && d.key === key) {
    frame.contentWindow.postMessage(d.msg, "*");
    // The menu follows the app's theme.
    if (d.msg?.event === "theme" && d.msg.data) {
      for (const [k, v] of Object.entries(d.msg.data)) if (k.startsWith("--") && typeof v === "string") document.documentElement.style.setProperty(k, v);
    }
    return;
  }
  if (d.type === "hide" && d.key === key && frame) return (frame.hidden = true, closeMenu(), letThrough(true));
  if (d.type === "reset" && d.key === key) return (rects = [], closeMenu(), letThrough(true));
  if (d.type === "menu" && d.key === key && Array.isArray(d.items)) return openMenu(d.items, Number(d.x) || 0, Number(d.y) || 0);
});

addEventListener("message", (e) => {
  const m = e.data;
  if (!frame || e.source !== frame.contentWindow || !m || m.glyx !== 1) return;
  if (m.type === "rects") {
    rects = Array.isArray(m.rects) ? m.rects.slice(0, 32).filter((r) => r && typeof r === "object").map((r) => ({ x: +r.x, y: +r.y, w: +r.w, h: +r.h })) : [];
    return;
  }
  if (m.type === "hit") {
    // Only the latest probe's answer counts; "leave" (no seq) always does.
    if (!menuEl && (m.seq == null || m.seq === seq)) letThrough(!m.hit);
    return;
  }
  up({ type: "msg", key, msg: m });
});

// Where the pointer is while the window lets it through (pet_window.rs follow), at most one
// probe a frame.
let pending = null;
await listen("glyx:pet-cursor", (e) => {
  const [x, y] = Array.isArray(e.payload) ? e.payload : [];
  if (!through || menuEl || !frame?.contentWindow || !Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return;
  if (!cursor) {
    if (rects.some((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)) letThrough(false);
    return;
  }
  const first = !pending;
  pending = [x, y];
  if (!first) return;
  requestAnimationFrame(() => {
    const [px, py] = pending;
    pending = null;
    frame?.contentWindow?.postMessage({ glyx: 1, event: "probe", data: { x: px, y: py, seq: ++seq } }, "*");
  });
});

up({ type: "hello" });
