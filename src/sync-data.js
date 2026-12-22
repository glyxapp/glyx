// Settings › Sync › Manage synced data (docs/sync.md §6.2, §6.3): which computers have what, as a
// table with a column for each computer, or everything on all of them. Under it are the group's
// spaces, which the page has no word for: what is ticked for some computers only is in a space of
// exactly those, sealed with a key of its own that the others do not have, and what is ticked for
// all is in Everything. What is ticked waits for Apply, and goes to the host at once
// (sync_spread: Windows Hello asks one time); a computer left out asks its user whether to keep
// or delete the copy it has.

import { h } from "./dom.js";
import { t } from "./i18n.js";
import { subHead } from "./settings-parts.js";
import { text } from "./text.js";

/** The column that stands for the others while this computer is alone: those added later. */
export const LATER = "@later";

/** "A, B and C". */
export const listed = (names) => (names.length < 2 ? names.join("")
  : t("{list} and {last}", { list: names.slice(0, -1).join(", "), last: names[names.length - 1] }));

/** What a row of data this computer holds and is no longer given says (sync_outside's `{ keys, kept }`). */
export function outsideText({ keys, kept }) {
  const what = keys === 1 ? t("{n} piece of data goes to other computers only.", { n: keys }) : t("{n} pieces of data go to other computers only.", { n: keys });
  return `${what} ${kept ? t("Kept here, as you said: it no longer syncs.") : t("It no longer syncs here: keep this computer's copy, or delete it.")}`;
}

const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const keyOf = (plugin, col) => (col == null ? plugin : `${plugin}\n${col}`);

/** What is ticked and not applied yet; `held` is an object kept while Settings is open. */
export function ticksOf(held) {
  // key → the other computers ticked; what is synced here again; Everything or Customize as picked (null: as it is).
  held.draft ??= new Map();
  held.again ??= new Set();
  held.custom ??= null;
  held.open ??= new Set();
  return held;
}

export function clearTicks(held) {
  held.draft = new Map();
  held.again = new Set();
  held.custom = null;
}

/** Computers beside this one, or the one column that stands for them. */
export function columns(devices) {
  const others = (devices.devices || []).filter((d) => !d.removed && d.id !== devices.me).map((d) => ({ id: d.id, name: d.name }));
  return others.length ? others : [{ id: LATER, name: t("Computers you add later") }];
}

/**
 * The rows: `{ key, plugin, collection, name, note, kind, now, every, own, parts }`, a plugin's
 * collections in its `parts`. `kind`: "pick" (its computers can be ticked), "each" (every computer
 * counts its own), "off" (turned off on this computer, by a switch the page no longer has), "away"
 * (on other computers only: changed on one that has it). `now`: the other computers that have it;
 * `every`: it is in Everything, so a computer added later gets it. A collection that was never
 * given computers of its own (`own` false) goes with its plugin.
 */
export function rowsOf({ cols, plugins, spaces, collections, nameOf }) {
  const place = (space) => {
    const s = (spaces?.spaces || []).find((x) => x.id === space);
    if (!s) return { now: new Set(cols.map((c) => c.id)), every: true, held: true };
    return { now: new Set(s.members.map((m) => m.id).filter((id) => cols.some((c) => c.id === id))), every: false, held: s.held };
  };
  const labels = (list) => (list || []).map((l) => text(l)).join(", ");
  return plugins.filter((p) => p.shared?.length || p.each?.length).map((p) => {
    const at = place(spaces?.plugins?.[p.plugin] || "");
    const row = (collection, where, synced) => ({ key: keyOf(p.plugin, collection), plugin: p.plugin, collection, ...where,
      kind: !synced ? "off" : where.held ? "pick" : "away" });
    const each = p.each?.length ? t("Each computer keeps its own: {list}", { list: labels(p.each) }) : "";
    if (!p.shared?.length) return { ...row(null, at, p.synced), kind: p.synced ? "each" : "off", name: nameOf(p.plugin), note: each, own: true, parts: [] };
    const assigned = spaces?.collections?.[p.plugin] || {};
    const parts = !p.synced ? [] : (collections?.[p.plugin] || []).map((c) => {
      const own = c.collection in assigned;
      return { ...row(c.collection, own ? place(assigned[c.collection]) : at, c.synced), own, name: c.collection, note: "", parts: [] };
    });
    // One collection is its plugin's row said again, unless it was given computers of its own.
    const shown = parts.length > 1 || parts.some((x) => x.own || x.kind !== "pick") ? parts : [];
    return { ...row(null, at, p.synced), name: nameOf(p.plugin), note: [labels(p.shared), each].filter(Boolean).join(". "), own: true, parts: shown };
  });
}

const flat = (rows) => rows.flatMap((r) => [r, ...r.parts]);

/** The other computers ticked on row `r` now: as picked, else its plugin's for one that goes with it, else as they are. */
export function tickedOn(r, rows, held) {
  const picked = held.draft.get(r.key);
  if (picked) return picked;
  const plugin = r.collection != null && !r.own ? held.draft.get(r.plugin) : null;
  return plugin || r.now;
}

/** Whether nothing is set apart: all of it on every computer, those added later too. */
export const allEverywhere = (rows) => flat(rows).every((r) => r.kind === "each" || (r.kind === "pick" && r.every));

/** How many things are not on every computer. */
export const apart = (rows) => flat(rows).filter((r) => r.kind !== "each" && (r.kind !== "pick" || !r.every) && (r.own || r.kind === "off")).length;

/** The changes picked, plugins before their collections: `{ row, lost, gained, devices }` (devices null: every computer). */
export function changesOf(rows, cols, held) {
  return flat(rows).filter((r) => held.draft.has(r.key)).map((r) => {
    const to = held.draft.get(r.key);
    const all = cols.every((c) => to.has(c.id));
    const names = (ids) => cols.filter((c) => ids(c.id)).map((c) => c.name);
    return { row: r, lost: names((id) => r.now.has(id) && !to.has(id)), gained: names((id) => !r.now.has(id) && to.has(id)),
      devices: all ? null : [...to].filter((id) => id !== LATER), alone: !to.size };
  });
}

/** A change in words, as the bar that applies it says it. */
function said({ row, lost, gained, alone }, what) {
  if (lost.length && lost[0] === t("Computers you add later")) return t("{what} stays on this computer only.", { what });
  const out = [];
  if (gained.length) out.push(t("{what} goes to {names}.", { what, names: listed(gained) }));
  if (lost.length) {
    out.push(alone ? t("{what} is on this computer only.", { what }) : "",
      lost.length === 1 ? t("{names} no longer gets {what}, and asks whether to keep or delete the copy it has.", { names: lost[0], what })
        : t("{names} no longer get {what}, and each asks whether to keep or delete the copy it has.", { names: listed(lost), what }));
  }
  if (!out.length && !row.every) out.push(t("{what} goes to computers added later too.", { what }));
  return out.filter(Boolean).join(" ") || t("{what} stays on the computers it is on.", { what });
}

/**
 * The page's nodes.
 * @param {{ cols: { id: string, name: string }[], rows: object[] | null, held: object, me: string, back(): void, here: string[],
 *   apply: ((items: object[], again: object[]) => Promise<void>) | null, button: Function, group: Function }} ui
 * `rows` null: the group could not be asked. `apply` null: sync is not on yet, and what is ticked
 * is taken when it starts. `here`: what never leaves a computer, in words.
 */
export function dataView(ui) {
  const { cols, rows, me, group } = ui;
  const held = ticksOf(ui.held);
  const root = h("div", { class: "sync-data" });
  const parts = rows ? flat(rows) : [];
  const nameOf = (r) => (r.collection == null ? r.name : `${rows.find((p) => p.plugin === r.plugin)?.name} › ${r.name}`);
  // What was picked and is so by now (applied, or changed on another computer) is no change any more.
  for (const [key, to] of held.draft) {
    const r = parts.find((x) => x.key === key);
    const goes = r && r.collection != null && !r.own && held.draft.has(r.plugin);
    if (rows && (!r || r.kind !== "pick" || (!goes && same(to, r.now) && (r.every || to.size < cols.length)))) held.draft.delete(key);
  }
  for (const key of held.again) if (rows && parts.find((r) => r.key === key)?.kind !== "off") held.again.delete(key);

  const custom = () => held.custom ?? (!allEverywhere(rows) || held.draft.size > 0);

  function mode(id) {
    held.draft.clear();
    held.again.clear();
    held.custom = id === "custom";
    if (id === "all") {
      for (const r of parts) {
        if (r.kind === "off") held.again.add(r.key);
        else if (r.kind === "pick" && !r.every && r.own) held.draft.set(r.key, new Set(cols.map((c) => c.id)));
      }
    }
    draw(`[data-mode="${id}"]`);
  }

  function tick(r, id) {
    if (id === "me") held.again.has(r.key) ? held.again.delete(r.key) : held.again.add(r.key);
    else {
      const to = new Set(tickedOn(r, rows, held));
      to.has(id) ? to.delete(id) : to.add(id);
      // Back as it was: nothing to apply. A part that goes with its plugin is measured against that.
      const was = r.collection != null && !r.own ? held.draft.get(r.plugin) || r.now : r.now;
      if (same(to, was)) held.draft.delete(r.key);
      else held.draft.set(r.key, to);
      // Before sync is on, a widget that stays here stays whole: its parts go with it.
      if (stays(r)) for (const x of r.parts) held.draft.delete(x.key);
    }
    draw();
    [...root.querySelectorAll(".sync-tick")].find((b) => b.dataset.key === r.key && b.dataset.pc === id)?.focus();
  }

  /** Sync is not on yet, and row `r` (or the widget it is a part of) stays on this computer. */
  const stays = (r) => !ui.apply && held.draft.get(r.plugin)?.size === 0;

  function cell(r, id, name, on, locked) {
    const box = h("input", { type: "checkbox", class: "sync-tick", "aria-label": t("{what} on {name}", { what: nameOf(r), name }), "data-key": r.key, "data-pc": id, disabled: locked });
    box.checked = on;
    box.onchange = () => tick(r, id);
    return h("td", { class: "pc" }, box);
  }

  function line(r, sub = false) {
    const free = custom();
    const on = tickedOn(r, rows, held);
    const mine = r.kind === "off" ? held.again.has(r.key) : r.kind !== "away";
    const note = { off: t("Turned off on this computer before: it does not sync here."), away: t("Not on this computer: change it on one that has it.") }[r.kind] || r.note;
    const more = r.parts.length ? h("button", { type: "button", class: "link sync-parts", "aria-expanded": String(open(r)), "data-parts": r.key, onclick: () => {
      held.open.has(r.key) ? held.open.delete(r.key) : held.open.add(r.key);
      draw(`[data-parts="${r.key}"]`);
    } }, h("span", { class: "as-chev", "aria-hidden": "true" }), t("Each part ({n})", { n: r.parts.length })) : "";
    return h("tr", { class: sub ? "sub" : null }, h("th", { scope: "row" }, h("span", { class: "sync-what" }, r.name), h("span", { class: "sync-note" }, note), more),
      cell(r, "me", me, mine, r.kind !== "off" || !free),
      ...cols.map((c) => cell(r, c.id, c.name, on.has(c.id), r.kind !== "pick" || !free || (sub && stays(r)))));
  }
  // Open once its parts are not all where it is: that must not be out of sight.
  const open = (r) => held.open.has(r.key) || r.parts.some((x) => x.kind !== r.kind || !same(tickedOn(x, rows, held), tickedOn(r, rows, held)));

  function table() {
    const head = h("tr", {}, h("th", { scope: "col" }, t("Data")), h("th", { scope: "col", class: "pc" }, h("small", {}, t("This computer")), me),
      ...cols.map((c) => h("th", { scope: "col", class: "pc" }, c.name)));
    const board = h("tr", {}, h("th", { scope: "row" }, h("span", { class: "sync-what" }, t("Dashboard")),
      h("span", { class: "sync-note" }, t("Always synced: each computer's pages are a profile of their own."))),
      ...[{ id: "me", name: me }, ...cols].map((c) => {
        const box = h("input", { type: "checkbox", class: "sync-tick", disabled: true, "aria-label": t("{what} on {name}", { what: t("Dashboard"), name: c.name }) });
        box.checked = true;
        return h("td", { class: "pc" }, box);
      }));
    const body = rows.flatMap((r) => [line(r), ...(r.parts.length && open(r) ? r.parts.map((x) => line(x, true)) : [])]);
    return h("div", { class: "sync-scroll", tabindex: "0", role: "region", "aria-label": t("Which computers have what") },
      h("table", { class: "sync-grid" }, h("thead", {}, head), h("tbody", {}, board, ...body)));
  }

  function bar() {
    if (!ui.apply) return "";
    const changes = changesOf(rows, cols, held);
    const again = parts.filter((r) => held.again.has(r.key));
    if (!changes.length && !again.length) return "";
    const lines = [...changes.map((c) => said(c, nameOf(c.row))), ...again.map((r) => t("{what} syncs on this computer again.", { what: nameOf(r) }))];
    return h("div", { class: "sync-save", role: "status" },
      h("div", { class: "as-text" }, ...lines.map((l) => h("div", { class: "as-desc" }, l))),
      h("div", { class: "as-btns" }, h("button", { class: "btn small", onclick: () => (clearTicks(held), draw()) }, t("Discard")),
        ui.button(t("Apply"), () => ui.apply(changes.map((c) => ({ plugin: c.row.plugin, collection: c.row.collection, devices: c.devices })), again), "primary")));
  }

  function draw(focus = null) {
    if (!rows) return root.replaceChildren(subHead(t("Manage synced data"), "", t("Back to Sync"), ui.back),
      h("div", { class: "as-row as-empty" }, t("The group cannot be reached now, so what is on which computer cannot be shown.")));
    const scroll = root.querySelector(".sync-scroll")?.scrollLeft || 0;
    const free = custom();
    const choice = (id, on, name, note) => h("button", { type: "button", role: "radio", class: "sync-mode-pick", "aria-checked": String(on), "data-mode": id, onclick: () => mode(id) },
      h("span", { class: "sync-dot", "aria-hidden": "true" }), h("span", {}, h("span", { class: "as-label" }, name), h("span", { class: "as-desc" }, note)));
    const which = group(t("Which computers have what"), null, table());
    which.querySelector(".as-card").after(h("p", { class: "sync-legend" }, [
      t("A grey box cannot be changed here."),
      ui.apply ? t("A computer you untick asks whether to keep or delete the copy it has.") : t("What you untick stays on this computer when sync starts."),
      t("A computer added later gets what is ticked for every computer."),
    ].join(" ")));
    root.replaceChildren(subHead(t("Manage synced data"), t("It holds for every computer of the group."), t("Back to Sync"), ui.back),
      h("div", { class: "sync-modes", role: "radiogroup", "aria-label": t("What syncs") },
        choice("all", !free, t("Sync everything"), t("Widgets you add later sync too.")),
        choice("custom", free, t("Customize what syncs"), t("Tick the computers each thing is on."))),
      which, group(t("Always stays on each computer"), null, h("p", { class: "sync-legend" }, ui.here.join(" "))), bar());
    root.querySelector(".sync-scroll").scrollLeft = scroll;
    if (focus) root.querySelector(focus)?.focus();
  }
  draw();
  return [root];
}
