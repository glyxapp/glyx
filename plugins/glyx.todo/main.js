// The list, a state the host keeps (manifest.state "items", docs/widget-data.md §7.4), declared
// with host.widget: every widget with the same list name, and this widget's panel, write to it on
// the host, one change at a time, so none drops another's. The SDK opens it under the key the
// list's name gives (`todo:<name>`, as before states), draws when it changes, holds the draw while
// a task is being edited, and moves the ages on each minute, from the host's clock too while the
// window is hidden (a To-do in the tray or a pill). `items` is what it holds now, this page's
// writes included. A write the host refuses (a full store, a data folder that takes none) is
// undone on the page and said on the card's error line by the SDK.
let items = [];
let doneLast = true;

const STR = {
  add: { en: "Add a task", vi: "Thêm việc" },
  empty: { en: "Nothing to do. Add a task above.", vi: "Chưa có việc nào. Thêm việc ở trên." },
  markDone: { en: "Mark as done", vi: "Đánh dấu đã xong" },
  markOpen: { en: "Mark as not done", vi: "Đánh dấu chưa xong" },
  editHint: { en: "Double-click to edit", vi: "Bấm đúp để sửa" },
  delete: { en: "Delete", vi: "Xoá" },
  added: { en: "Added {when}", vi: "Thêm lúc {when}" },
  doneAt: { en: "Done {when}", vi: "Xong lúc {when}" },
  now: { en: "now", vi: "mới" },
  mins: { en: "{n}m", vi: "{n} phút" },
  hours: { en: "{n}h", vi: "{n} giờ" },
  days: { en: "{n}d", vi: "{n} ngày" },
  deleted: { en: "Task deleted", vi: "Đã xoá việc" },
  cleared1: { en: "1 finished task cleared", vi: "Đã dọn 1 việc đã xong" },
  cleared: { en: "{n} finished tasks cleared", vi: "Đã dọn {n} việc đã xong" },
  undo: { en: "Undo", vi: "Hoàn tác" },
  clear: { en: "Clear finished", vi: "Dọn việc đã xong" },
  left: { en: "left", vi: "còn lại" },
  done: { en: "Done", vi: "Xong" },
  noTasks: { en: "No tasks", vi: "Chưa có việc" },
  allDone: { en: "All done", vi: "Đã xong hết" },
  nothing: { en: "Nothing to do", vi: "Không có việc gì" },
  subLeft: { en: "left · {next}", vi: "còn lại · {next}" },
  subAllDone: { en: "all done", vi: "đã xong hết" },
  subNothing: { en: "nothing to do", vi: "không có việc gì" },
  sep: { en: "Done · {n}", vi: "Đã xong · {n}" },
  nLeft: { en: "{n} left", vi: "Còn {n}" },
  count: { en: "{done}/{total} done", vi: "{done}/{total} xong" },
  heroLeft1: { en: "1 task left", vi: "Còn 1 việc" },
  heroLeft: { en: "{n} tasks left", vi: "Còn {n} việc" },
  heroDone: { en: "{done} of {total} done", vi: "Xong {done}/{total}" },
  heroToday: { en: " · {n} today", vi: " · {n} hôm nay" },
  notOpen: { en: "The list is not open yet", vi: "Danh sách chưa mở" },
};
const T = host.strings(STR);
const el = host.el;
const num = (n) => n.toLocaleString(host.locale);

const CHECK = '<svg width="10" height="10" viewBox="0 0 24 24"><path d="M5 12.5 10 17l9-10"/></svg>';

const editing = () => document.activeElement?.isContentEditable;

/** "now", "5m", "3h", "2d": how long ago, short enough for the end of a task's line. */
function ago(t) {
  const m = Math.floor((Date.now() - t) / 60_000);
  if (!(m >= 1)) return T("now");
  if (m < 60) return T("mins", { n: m });
  if (m < 48 * 60) return T("hours", { n: Math.floor(m / 60) });
  return T("days", { n: Math.floor(m / 1440) });
}

/** The day of `t` in the user's time zone (Settings), as "2026-10-31". */
const dayOf = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone }).format(t);

/**
 * Ops on the list, shown at once. One the host refuses is undone on the page and said on the
 * card's error line (the SDK), until one goes through. `write` resolves once the host took them
 * and rejects when it did not, for a command to say so (its caller hears it); `change` lets go.
 */
function write(ops) {
  return w.state.items ? w.state.items.ops(ops) : Promise.reject(new Error(T("notOpen")));
}
function change(ops) {
  write(ops).catch(() => {});
}

function update(id, patch) {
  change([{ op: "update", id, patch }]);
}

function row(item) {
  const li = el("li", item.done ? "done" : "");
  // An item for the host's menu (manifest.itemActions): right-click, Menu key, long press.
  li.dataset.item = item.id;
  li.dataset.copy = item.text;
  const box = el("button", "box");
  box.type = "button";
  box.innerHTML = CHECK;
  box.setAttribute("aria-label", T(item.done ? "markOpen" : "markDone"));
  // null takes doneAt out of the item (a shallow merge patch).
  box.addEventListener("click", () => {
    // A burst of the skin's glyphs from the box, as the task is done (the row is drawn again after).
    if (!item.done) host.celebrate?.(box), host.emit?.("todo.done");
    update(item.id, { done: !item.done, doneAt: item.done ? null : Date.now() });
  });
  const txt = el("span", "txt", item.text);
  txt.title = T("editHint");
  // Double-click (or Edit in the item menu) edits in place; Enter or leaving the field saves,
  // Escape cancels.
  txt.addEventListener("dblclick", () => edit(txt));
  txt.addEventListener("keydown", (e) => {
    if (e.key === "Enter") (e.preventDefault(), txt.blur());
    if (e.key === "Escape") (txt.textContent = item.text), txt.blur();
  });
  txt.addEventListener("blur", () => {
    if (txt.contentEditable !== "true") return;
    txt.contentEditable = "false";
    const text = txt.textContent.trim();
    // A change that came during the edit was held (hold()); the SDK draws it now the edit is over.
    if (!text) remove(item.id);
    else if (text !== item.text) update(item.id, { text });
  });
  const del = el("button", "del", "×");
  del.type = "button";
  del.setAttribute("aria-label", T("delete"));
  del.addEventListener("click", () => remove(item.id));
  const when = item.done ? item.doneAt : item.at;
  const age = when ? el("small", "age", ago(when)) : null;
  if (age) {
    // Kept on the element so the minute tick can redraw the age without the whole list.
    age.dataset.when = when;
    const at = new Intl.DateTimeFormat(host.locale, { dateStyle: "medium", timeStyle: "short", timeZone: host.timeZone }).format(when);
    age.title = T(item.done ? "doneAt" : "added", { when: at });
  }
  li.append(box, txt, ...(age ? [age] : []), del);
  return li;
}

function edit(txt) {
  txt.contentEditable = "true";
  txt.focus();
  getSelection().selectAllChildren(txt);
}

/**
 * Deletes tasks, with Undo in a toast; they come back where they were: each after the task that
 * was before it, so tasks another widget added meanwhile do not shift them.
 */
function removeWhere(test, what) {
  const before = items;
  const ids = before.filter(test).map((i) => i.id);
  if (!ids.length) return;
  change([{ op: "remove", ids }]);
  host.toast(what(ids.length), { action: T("undo") }).then((undo) => {
    if (!undo) return;
    change(before.flatMap((it, i) => (ids.includes(it.id) ? [{ op: "insert", item: it, at: i === 0 ? "start" : { after: before[i - 1].id } }] : [])));
  });
}

function remove(id) {
  removeWhere((i) => i.id === id, () => T("deleted"));
}

host.items.on("toggle", (id) => {
  const it = items.find((i) => i.id === id);
  if (!it) return;
  const box = document.querySelector(`li[data-item="${CSS.escape(id)}"] .box`);
  if (!it.done && box) host.celebrate?.(box), host.emit?.("todo.done");
  update(id, { done: !it.done, doneAt: it.done ? null : Date.now() });
});
host.items.on("edit", (id) => {
  const txt = document.querySelector(`li[data-item="${CSS.escape(id)}"] .txt`);
  if (txt) edit(txt);
});
host.items.on("delete", remove);

/** A new task at the end of the list; also from text dropped on it (its first line). Resolves once saved. */
function add(text) {
  const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, done: false, at: Date.now() };
  return write([{ op: "insert", item, at: "end" }]);
}
// "Add a task" (manifest.contributes.commands), from the palette or another package
// (host.commands.run): it fails when the host did not save it, and with no text.
host.commands?.on("add", ({ text }) => (text.trim() ? add(text.trim().slice(0, 300)).then(() => ({})) : false));
host.onDrop(({ value }) => {
  const text = value.split("\n").map((l) => l.trim()).find(Boolean);
  if (text) add(text.slice(0, 300)).catch(() => {});
});

/**
 * Columns half wide or wider (index.html): tall, with the open tasks fitting one column, open
 * and finished side by side (html[data-split]); else all in as few columns as fill the height
 * (--lanes), so a short list is not spread thin over three with a band empty under them.
 */
let laidOut = "";
function layout() {
  const root = document.documentElement;
  const list = document.getElementById("items");
  const { w, h, fixed } = host.size;
  // Measured in two columns, the fewest it picks.
  root.removeAttribute("data-split");
  list.style.setProperty("--lanes", "2");
  let now = "";
  const rows = [...list.children].filter((li) => !li.classList.contains("sep"));
  if ((w === "half" || w === "full") && rows.length) {
    // How many rows fit under the add bar and above the footer, in the frame's px.
    const zoom = parseFloat(getComputedStyle(root).zoom) || 1;
    const foot = document.getElementById("foot").getBoundingClientRect().height;
    const room = innerHeight - list.getBoundingClientRect().top - (foot ? foot + 8 * zoom : 0) - 14 * zoom;
    const row = Math.max(...rows.slice(0, 6).map((li) => li.getBoundingClientRect().height));
    const fit = Math.max(1, Math.floor(room / row));
    const open = rows.filter((li) => !li.classList.contains("done")).length;
    const done = rows.length - open;
    if ((h === "tall" || h === "screen") && doneLast && open && done && (!fixed || open <= fit)) now = "split";
    else if (fixed) now = String(Math.min(w === "full" ? 3 : 2, Math.max(2, Math.ceil(list.children.length / fit))));
  }
  if (now === "split") root.setAttribute("data-split", "");
  if (now && now !== "split") list.style.setProperty("--lanes", now);
  else list.style.removeProperty("--lanes");
  if (now !== laidOut) {
    laidOut = now;
    host.fit();
  }
}
// A new size class draws again (render, "size"); a resize within one lays the columns out again.
addEventListener("resize", layout);

/**
 * The widget one line tall or mini wide (index.html .gl): the open tasks counted, the next one
 * (or "left" when mini) and a bar of what is done; a check when none is open. The same summary
 * goes to the tray and pills (`glanceOf`, the widget's glance).
 */
function drawGlance(open, done, p) {
  const total = open.length + done;
  const n = document.getElementById("glN");
  if (open.length) n.textContent = num(open.length);
  else {
    const ok = el("span", "gl-ok");
    ok.innerHTML = CHECK;
    n.replaceChildren(ok);
  }
  document.getElementById("glWhat").textContent = T(open.length ? "left" : total ? "done" : "noTasks");
  const next = document.getElementById("glNext");
  next.textContent = open.length ? open[0].text : T(total ? "allDone" : "nothing");
  next.classList.toggle("none", !open.length);
  document.getElementById("glProg").hidden = !total;
  document.getElementById("glBar").style.width = `${p}%`;
  document.getElementById("glDone").textContent = `${num(done)}/${num(total)}`;
  document.getElementById("gl").title = open.length ? open.slice(0, 8).map((i) => `• ${i.text}`).join("\n") : "";
}

/** The tray and pills: the open tasks counted, the next one, a bar of what is done. */
function glanceOf(list) {
  const open = list.filter((i) => !i.done);
  const total = list.length;
  return {
    text: open.length ? num(open.length) : "✓",
    sub: open.length ? T("subLeft", { next: open[0].text }) : T(total ? "subAllDone" : "subNothing"),
    ...(total ? { progress: ((total - open.length) / total) * 100 } : {}),
  };
}

/** The day draw() counted "today" in, so the minute tick sees the day roll over. */
let today = "";

function draw() {
  const open = items.filter((i) => !i.done);
  const finished = items.filter((i) => i.done);
  const list = document.getElementById("items");
  // Finished tasks moved to the bottom get a heading (hidden when short, index.html).
  const sep = el("li", "sep", T("sep", { n: num(finished.length) }));
  list.replaceChildren(...(doneLast ? [...open.map(row), ...(open.length && finished.length ? [sep] : []), ...finished.map(row)] : items.map(row)));
  const done = finished.length;
  const left = open.length;
  const p = items.length ? (done / items.length) * 100 : 0;
  document.getElementById("foot").hidden = !items.length;
  document.getElementById("bar").style.width = `${p}%`;
  document.getElementById("left").textContent = left ? T("nLeft", { n: num(left) }) : T("allDone");
  host.actions.update("clear", { hidden: !done, text: T("clear") });
  document.getElementById("count").hidden = !items.length;
  document.getElementById("countText").textContent = T("count", { done: num(done), total: num(items.length) });
  for (const id of ["ring", "ring2"]) document.getElementById(id).style.setProperty("--p", p.toFixed(1));
  today = dayOf(Date.now());
  const todayDone = finished.filter((i) => i.doneAt && dayOf(i.doneAt) === today).length;
  document.getElementById("hero").hidden = !items.length;
  document.getElementById("heroLeft").textContent = left === 1 ? T("heroLeft1") : left ? T("heroLeft", { n: num(left) }) : T("allDone");
  document.getElementById("heroDone").textContent = T("heroDone", { done: num(done), total: num(items.length) }) + (todayDone ? T("heroToday", { n: num(todayDone) }) : "");
  drawGlance(open, done, p);
  layout();
}

/** Every minute the ages ("5m") move on in place; a new day draws all for "N today". */
function ages() {
  if (dayOf(Date.now()) !== today) return draw();
  for (const age of document.querySelectorAll(".age[data-when]")) age.textContent = ago(Number(age.dataset.when));
}

document.getElementById("input").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const input = e.target;
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  // A task the host did not save (the SDK says why on the card) comes back to the box, to try
  // again; not over what was typed since.
  add(text).catch(() => {
    if (!input.value) input.value = text;
  });
});

// "Clear finished" is a declared action (manifest.actions): in the title row or its ⋯ menu.
host.actions.on("clear", () => {
  removeWhere((i) => i.done, (n) => (n === 1 ? T("cleared1") : T("cleared", { n: num(n) })));
});

host.setHeader({ refresh: false });

const w = host.widget({
  state: {
    // The same key as before states: the list's name, trimmed. `at` is when a task was added, so
    // tasks kept from before states were declared keep it on the host too (`atOf`).
    items: { key: (cfg) => `todo:${(cfg.list || "default").trim()}`, default: [], atOf: (item) => item?.at ?? null },
  },
  tick: "minute",
  // Drawing again while a task is being edited would throw the edit away.
  hold: editing,
  glance: ({ state }) => glanceOf(state.items.value || []),
  render({ state, config, changed, first }) {
    items = state.items.value || [];
    doneLast = config.doneLast !== false;
    if (first) {
      // host.locale is known once the host has sent the widget's context.
      document.getElementById("input").placeholder = T("add");
      document.getElementById("items").dataset.empty = T("empty");
    }
    // Only the time moved on: the ages; only the size changed: the columns.
    if (changed.every((c) => c === "now")) return ages();
    if (changed.every((c) => c === "size" || c === "theme")) return layout();
    draw();
  },
});
