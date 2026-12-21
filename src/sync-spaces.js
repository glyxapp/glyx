// Settings › Sync › Spaces (docs/sync.md §6.2, §6.3, §6.7, §16.7): some data on some computers only.
// Where a plugin's data goes is its space, picked on its row (docs/profiles.md §6.6): every
// computer, a space, or only this computer; there is no switch per computer any more.
// A space has a key of its own; a computer outside it neither fetches nor opens what is in it.
// The group's spaces and who is in each, a new one, who is in one, and which space a plugin, or
// one of its collections (To-do: a list), is in. Data moved to a space no longer syncs on the
// computers outside it, so a move is asked first (and Windows Hello asks too, sync_cmd.rs); each
// of those computers keeps its copy until its user says to keep it or delete it there.

import { h } from "./dom.js";
import { ask, modal } from "./dialog.js";
import { t } from "./i18n.js";

/** "A, B and C". */
export const listed = (names) => (names.length < 2 ? names.join("")
  : t("{list} and {last}", { list: names.slice(0, -1).join(", "), last: names[names.length - 1] }));

/**
 * What a move to another space says before it is done. `to` is the space's name (null:
 * Everything); `outside` the computers not in it.
 */
export function moveText(what, to, outside) {
  if (!to) return t("Move {what} back to Everything? Every computer of the group syncs it again.", { what });
  const names = listed(outside);
  const gone = !outside.length ? ""
    : outside.length === 1 ? t("{names} is not in it: it no longer gets it, and asks whether to keep or delete the copy it has.", { names })
      : t("{names} are not in it: they no longer get it, and each asks whether to keep or delete the copy they have.", { names });
  return `${t("Move {what} to the space \"{to}\"?", { what, to })}${gone ? ` ${gone}` : ""}`;
}

/** What the row of data this computer had turned off says: the switch is gone, its choice holds. */
export const OFF_NOTE = () => t("Turned off on this computer before: it does not sync here. Pick where it goes, or sync it here again.");

/** What a row of data of a space this computer is not in says (sync_outside's `{ name, keys, plugins, kept }`). */
export function outsideText(o) {
  const v = { n: o.keys, plugins: listed(o.plugins), name: o.name };
  const what = o.keys === 1 ? t("{n} piece of data of {plugins} is in the space \"{name}\", which this computer is not in.", v)
    : t("{n} pieces of data of {plugins} are in the space \"{name}\", which this computer is not in.", v);
  const now = o.kept ? t("Kept here, as you said: it no longer syncs.") : t("It no longer syncs here: keep this computer's copy, or delete it.");
  return `${what} ${now}`;
}

/**
 * The spaces' part of the page. `ui`: { env, call, item, group, button, draw }; `devices`: the
 * group's computers (sync_devices); `plugins`: sync_plugins. Returns { group, rows(p) }: the
 * Spaces group (null while sync is off or there is nothing to show), and for a plugin's row the
 * space picker and the rows of its collections.
 */
export async function spacesPart(ui, devices, plugins) {
  const { env, call, item, group, button, draw } = ui;
  const data = await env.invoke("sync_spaces").catch(() => null);
  if (!data) return { group: null, outside: null, rows: () => ({ picker: "", rows: [] }) };
  const away = await env.invoke("sync_outside").catch(() => []);
  const spaces = data.spaces || [];
  const held = spaces.filter((s) => s.held);
  const me = devices.me;
  const computers = (devices.devices || []).filter((d) => !d.removed);
  const nameOf = (id) => (id ? spaces.find((s) => s.id === id)?.name || t("a space") : null);
  const sharing = plugins.filter((p) => (p.shared || []).length);
  const cols = Object.fromEntries(await Promise.all(sharing.map(async (p) => [p.plugin, await env.invoke("sync_collections", { plugin: p.plugin }).catch(() => [])])));

  /** A dialog of the group's computers to tick, this one always in. Resolves to the ids, or null. */
  const pick = (title, chosen) => new Promise((resolve) => {
    let done = null;
    modal(title, (body, close) => {
      const boxes = computers.filter((d) => d.id !== me).map((d) => {
        const box = h("input", { type: "checkbox", class: "f-switch" });
        box.checked = chosen.includes(d.id);
        box.dataset.id = d.id;
        return h("label", { class: "as-row" }, h("span", { class: "as-label" }, d.name), box);
      });
      const ok = h("button", { class: "btn primary", onclick: () => ((done = boxes.map((l) => l.querySelector("input")).filter((b) => b.checked).map((b) => b.dataset.id)), close()) }, t("Save"));
      body.append(h("p", {}, t("This computer is in it. Which others are?")), ...(boxes.length ? boxes : [h("p", {}, t("No other computer is in the group yet."))]),
        h("div", { class: "as-btns" }, h("button", { class: "btn", onclick: close }, t("Cancel")), ok));
    }, () => resolve(done));
  });
  /** A dialog asking for a name. Resolves to it, or null. */
  const named = (title, now = "") => new Promise((resolve) => {
    let done = null;
    modal(title, (body, close) => {
      const input = h("input", { class: "f-input", value: now, maxlength: "40", "aria-label": t("Name") });
      const ok = () => ((done = input.value.trim() || null), close());
      input.addEventListener("keydown", (e) => e.key === "Enter" && ok());
      body.append(input, h("div", { class: "as-btns" }, h("button", { class: "btn", onclick: close }, t("Cancel")),
        h("button", { class: "btn primary", onclick: ok }, t("Save"))));
      setTimeout(() => input.focus(), 0);
    }, () => resolve(done));
  });

  /** The space of this computer alone, which Only this computer picks, when the group has one. */
  const solo = held.find((s) => s.members.length === 1 && s.members[0].id === me) || null;
  const meName = computers.find((d) => d.id === me)?.name || "";
  const HERE = "@here";

  /**
   * The space picker of a plugin (`col` null) or of one of its collections: every computer, the
   * spaces this computer is in, and only this computer, a space of it alone made the first time
   * it is picked. `off`: this computer had turned it off (the switch the page no longer has): it
   * is moved first, then turned on, so none of it goes to Everything on the way.
   */
  const picker = (plugin, col, current, off = false) => {
    const sel = h("select", { class: "f-select", "aria-label": t("Space") }, h("option", { value: "" }, t("Every computer")),
      ...held.filter((s) => s !== solo).map((s) => h("option", { value: s.id }, s.name)),
      h("option", { value: solo?.id || HERE }, t("Only this computer")));
    // In a space this computer is not in: shown, not to be picked here.
    if (current && !held.some((s) => s.id === current)) {
      sel.append(h("option", { value: current, disabled: true }, t("{name} (not this computer)", { name: nameOf(current) })));
    }
    sel.value = current || "";
    sel.onchange = async () => {
      const back = () => void (sel.value = current || "");
      const to = sel.value || null;
      const alone = to === HERE || (solo && to === solo.id);
      const space = spaces.find((s) => s.id === to);
      const outside = alone ? computers.filter((d) => d.id !== me).map((d) => d.name)
        : space ? computers.filter((d) => !space.members.some((m) => m.id === d.id)).map((d) => d.name) : [];
      const what = col ? t("the collection \"{col}\" of {plugin}", { col, plugin }) : plugin;
      if (!(await ask(moveText(what, alone ? t("Only this computer") : space?.name, outside), [[t("Move"), "primary", true], [t("Cancel"), "", false]]))) return back();
      const id = to === HERE ? await call("sync_space_new", { name: t("Only {name}", { name: meName }), devices: [] }, false) : to;
      if (to === HERE && !id) return back();
      if (!(await call("sync_assign", { plugin, collection: col, space: id || "" }, !off))) return back();
      if (off) await call(col ? "sync_collection" : "sync_plugin", col ? { plugin, collection: col, synced: true } : { plugin, synced: true });
    };
    return sel;
  };

  const rows = (p) => {
    const list = cols[p.plugin] || [];
    const assigned = data.collections?.[p.plugin] || {};
    return {
      picker: picker(p.plugin, null, data.plugins?.[p.plugin] || "", !p.synced),
      rows: list.map((c) => {
        // Turned off on this computer before: said, with the way back, until a space is picked.
        const off = !c.synced;
        const again = off ? button(t("Sync it here again"), () => call("sync_collection", { plugin: p.plugin, collection: c.collection, synced: true })) : "";
        return item(`${p.plugin} › ${c.collection}`, off ? `${t("One collection of it, chosen on its own.")} ${OFF_NOTE()}` : t("One collection of it, chosen on its own."),
          h("div", { class: "as-btns" }, again, picker(p.plugin, c.collection, assigned[c.collection] ?? data.plugins?.[p.plugin] ?? "", off)));
      }),
    };
  };

  const make = button(t("New space…"), async () => {
    const name = await named(t("A new space"));
    if (!name) return;
    const others = await pick(t("Who is in \"{name}\"", { name }), []);
    if (others === null) return;
    await call("sync_space_new", { name, devices: others });
  });
  const spaceRows = spaces.map((s) => {
    const members = s.members.map((d) => (d.id === me ? t("{name} (this computer)", { name: d.name }) : d.name));
    const who = s.held ? button(t("Who is in it…"), async () => {
      const chosen = await pick(t("Who is in \"{name}\"", { name: s.name }), s.members.map((d) => d.id));
      if (chosen !== null) await call("sync_space_members", { id: s.id, devices: chosen });
    }) : "";
    const rename = s.held ? button(t("Rename…"), async () => {
      const name = await named(t("Rename \"{name}\"", { name: s.name }), s.name);
      if (name) await call("sync_space_rename", { id: s.id, name });
    }) : "";
    const stop = s.held ? button(t("Stop using…"), async () => {
      const text = t("Stop using the space \"{name}\"? What is in it goes back to Everything, where every computer of the group syncs it.", { name: s.name });
      if (await ask(text, [[t("Stop using it"), "primary", true], [t("Cancel"), "", false]])) {
        await call("sync_space_rename", { id: s.id, name: s.name, gone: true });
      }
    }) : "";
    const note = s.held ? "" : ` ${t("This computer is not in it: what is in it does not come here.")}`;
    return item(s.name, `${t("In it: {names}.", { names: listed(members) || t("nobody") })}${note}`, h("div", { class: "as-btns" }, who, rename, stop));
  });
  const part = group(t("Spaces"), [
    t("Some data on some computers only."),
    t("A space has a key of its own: a computer outside it can neither fetch nor open what is in it, even with a copy of its whole disk."),
    t("A plugin, or one of its collections, is in one space; Everything is every computer of the group."),
  ].join(" "),
  item(t("Everything"), t("Every computer of the group."), ""), ...spaceRows,
  item(t("Another space"), t("Pick its name and which computers are in it; this computer is."), make));
  // What this computer holds of spaces it is not in: the user says whether it stays.
  const awayRows = away.map((o) => item(o.name, outsideText(o), h("div", { class: "as-btns" },
    o.kept ? "" : button(t("Keep here"), () => call("sync_outside_set", { id: o.id, keep: true })),
    button(t("Delete here…"), async () => {
      const text = t("Delete this computer's copy of what is in the space \"{name}\"? The computers in that space keep theirs.", { name: o.name });
      if (await ask(text, [[t("Delete here"), "danger", true], [t("Cancel"), "", false]])) await call("sync_outside_set", { id: o.id, keep: false });
    }))));
  const outside = awayRows.length
    ? group(t("Data of spaces this computer is not in"), t("It was moved to a space without this computer, or this computer was taken out of one."), ...awayRows)
    : null;
  void draw;
  return { group: part, outside, rows };
}
