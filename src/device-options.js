// Options of each computer (docs/sync.md §6.4), in a widget's drawer: an option whose value is
// right on one computer only (the drive of System, the city of Weather). The manifest marks it
// `"device": true`, or the user ticks it under "Only on this computer". Its value is kept in this
// computer's state\device-config.json (device_options_set), laid over glyx.yml's as the config
// loads; the file, which sync may share with the other computers, keeps its own.

import { h } from "./dom.js";
import { text } from "./text.js";
import { t } from "./i18n.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The options of `fields` (manifest.config) always kept per computer. */
export const marked = (fields) => Object.keys(fields || {}).filter((k) => fields[k]?.device === true);

/**
 * What a drawer's options come to: `file`, the options as glyx.yml is to have them (an option
 * kept here keeps the file's value), and `device`, this computer's changes ({ key: value }, null
 * letting one go), or null when there are none. `draft`: the options as the drawer has them;
 * `saved`: as the file has them; `own`: this computer's values as saved; `keys`: the options now
 * kept here; `always`: those the manifest keeps here (one not set here yet is no change as long
 * as it has the file's value, or its default from `defaults` when the file has none: Weather's
 * "Hanoi" counted as typed the moment its drawer opened, and was kept here on closing it). An
 * option ticked here that was not is a change even so. `empties`: { key: "" or [] }, what an
 * option of text or of a list is when it is emptied.
 */
export function split(draft, saved, own, keys, always = new Set(), defaults = {}, empties = {}) {
  const file = { ...draft };
  const device = {};
  for (const k of keys) {
    if (k in saved) file[k] = saved[k];
    else delete file[k];
    // What it is now here: this computer's value, else the file's (a marked option not set here yet).
    const was = k in own ? own[k] : always.has(k) ? (saved[k] ?? defaults[k] ?? null) : undefined;
    // Emptied here while the file has a value: kept here as empty (`empties`, the empty value of
    // its kind), where null let it go and the file's came back, the field filled again. A kind
    // with no empty value (a number, a choice) goes back to the file's, as before.
    const v = draft[k] !== undefined ? draft[k] : k in saved && k in empties ? empties[k] : null;
    if (!same(v, was)) device[k] = v;
  }
  // No longer kept here: the file's value is the drawer's now.
  for (const k of Object.keys(own)) if (!keys.has(k)) device[k] = null;
  return { file, device: Object.keys(device).length ? device : null };
}

/**
 * A drawer's options kept on this computer. `own`: this computer's values of the widget's
 * options as saved; `fields`: manifest.config; `now()`: [the drawer's options, the file's].
 * Gives `own`, `keys` (the options kept here, a Set the box below changes), `file()` (the options
 * as glyx.yml is to have them), `changes()` (split's `device`) and `save(env, id, show)`, which
 * sends the changes: true when there were none or they were saved.
 */
export function keptHere(own, fields, now) {
  own ||= {};
  const keys = new Set([...marked(fields), ...Object.keys(own)]);
  const fixed = new Set(marked(fields));
  // What each option of text or of a list is when emptied; the other kinds have no such value.
  const TEXT = new Set(["string", "url", "text"]);
  const empty = (f) => (TEXT.has(f?.type) ? "" : f?.type === "list" || String(f?.type).endsWith("[]") ? [] : undefined);
  const empties = Object.fromEntries(Object.entries(fields || {}).map(([k, f]) => [k, empty(f)]).filter(([, v]) => v !== undefined));
  // An option ticked at its default is kept here at that value.
  const of = () => {
    const [draft, saved] = now();
    const filled = { ...draft };
    for (const k of keys) if (filled[k] === undefined && fields?.[k]?.default !== undefined) filled[k] = fields[k].default;
    const defaults = Object.fromEntries([...fixed].filter((k) => fields[k].default !== undefined).map((k) => [k, fields[k].default]));
    return split(filled, saved, own, keys, fixed, defaults, empties);
  };
  return {
    own,
    keys,
    file: () => of().file,
    changes: () => of().device,
    async save(env, id, show) {
      const values = of().device;
      if (!values) return true;
      try {
        await env.invoke("device_options_set", { widgetId: id, values });
        return true;
      } catch (e) {
        show(e?.message || String(e));
        return false;
      }
    },
  };
}

/**
 * The "Only on this computer" box under a drawer's options: a switch for each option, those the
 * manifest marks on and fixed. `keys` (a Set) is changed in place; `onChange()` after each.
 */
export function onlyHere(fields, keys, onChange) {
  const always = new Set(marked(fields));
  const names = Object.keys(fields || {}).filter((k) => fields[k]?.type !== "secret" && !fields[k]?.secret);
  if (!names.length) return "";
  const rows = names.map((k) => {
    const box = h("input", { type: "checkbox", class: "f-switch", "aria-label": t("{option} only on this computer", { option: text(fields[k].label) || k }) });
    box.checked = keys.has(k);
    box.disabled = always.has(k);
    box.onchange = () => {
      if (box.checked) keys.add(k);
      else keys.delete(k);
      onChange();
    };
    const note = always.has(k) ? h("span", { class: "f-desc" }, t("The widget keeps it per computer.")) : "";
    return h("label", { class: "d-only-row" }, h("span", {}, text(fields[k].label) || k, note), box);
  });
  const open = names.some((k) => keys.has(k) && !always.has(k));
  return h("details", { class: "d-only", ...(open ? { open: true } : {}) },
    h("summary", {}, t("Only on this computer")),
    h("p", { class: "f-desc" }, t("A value ticked here stays on this computer: the other computers that sync the dashboard keep theirs.")),
    ...rows);
}
