// Settings › Pet and Settings › Assistant (docs/extension-kinds.md §4, docs/assistant.md §5):
// the pet that lives on the desktop (or on the dashboard), and apart from it the assistant in its drawer; each with its
// options and keys, and for the assistant the widgets it may read. Pages of app-settings.js (their
// `ctx`: { s, env, build, group, item, slot, draft, secrets }), saved with the panel's Save
// (petOps, petKeys).

import { h } from "./dom.js";
import { renderForm } from "./form.js";
import { text } from "./text.js";
import { t } from "./i18n.js";

/** The two places: the key in glyx.yml, the instance its keys are saved under, the kind of package that goes there. */
const SLOTS = {
  pet: { id: "@pet", kind: "pet" },
  assistant: { id: "@assistant", kind: "assistant" },
};

/** Settings › Pet: a pet, a character on the desktop or the dashboard (an assistant is in its own page). */
export const petPage = (ctx) => slotPage(ctx, "pet");

/** Settings › Assistant: the assistant in its drawer, its AI and keys, and what it may read. */
export const assistantPage = (ctx) => slotPage(ctx, "assistant");

function slotPage(ctx, slot) {
  const { s, group, item } = ctx;
  ctx.slot = slot;
  const all = Object.entries(s.plugins || {}).filter(([, m]) => Array.isArray(m.kinds) && m.kinds.includes(SLOTS[slot].kind));
  const saved = s.config?.[slot] || null;
  const cur = ctx.draft ??= structuredClone(saved || { plugin: "" });
  // None (or the switch off) hides the one chosen and keeps its options (`hidden`), as its menu's Hide does.
  const shown = cur.hidden ? "" : cur.plugin;
  const m = shown && s.plugins?.[shown];
  const choose = (value) => {
    // The one saved comes back with its options; another starts from its defaults.
    if (!value) ctx.draft = saved?.plugin ? { ...structuredClone(saved), hidden: true } : { plugin: "" };
    else if (value === saved?.plugin) ctx.draft = { ...structuredClone(saved), hidden: undefined };
    else ctx.draft = { plugin: value, config: {}, share: [] };
    ctx.secrets = {};
    ctx.build();
  };
  const entryOf = (x) => (slot === "assistant" ? x.contributes?.assistants : x.contributes?.pets)?.[0] || {};
  const nameOf = (x) => text(entryOf(x).name) || text(x.name);
  let out;
  if (slot === "assistant") {
    let control;
    if (all.length === 1) {
      // One assistant installed (Glyx's own): on or off.
      control = h("input", { type: "checkbox", class: "f-switch", checked: shown === all[0][0] });
      control.onchange = () => choose(control.checked ? all[0][0] : "");
    } else {
      control = h("select", { class: "f-input", "aria-label": t("Assistant") },
        h("option", { value: "" }, t("None")), ...all.map(([pid, x]) => h("option", { value: pid, selected: pid === shown }, nameOf(x))));
      control.onchange = () => choose(control.value);
    }
    out = [group(null, t("An assistant that answers your questions in a drawer on the right: ✦ in the title bar, or Ctrl+J. It uses the AI service and the key you set here."),
      item(t("Assistant"), all.length ? (all.length === 1 ? t("Show ✦ and answer in the drawer.") : t("Which assistant answers.")) : t("None is installed. Look in the Gallery."), control))];
  } else {
    out = [group(null,
      t("A character that lives on your desktop, over the other windows. It takes the pointer only where it is drawn; everywhere else you use your computer as before."),
      album(all, shown, choose, nameOf, entryOf, s.pluginBase, ctx.openGallery))];
    if (shown) {
      // Where it lives: the desktop unless kept inside Glyx's window (pet.js).
      const inside = h("input", { type: "checkbox", class: "f-switch", checked: !!cur.frameOnly });
      inside.onchange = () => (cur.frameOnly = inside.checked || undefined);
      out.push(group(null, null, item(t("Only inside Glyx's window"), t("Over the dashboard, under its panels, rather than on the desktop."), inside)));
    }
  }
  if (!m) return out;
  if (Object.keys(m.config || {}).length) {
    const saved = s.secrets?.[SLOTS[slot].id] || [];
    const secrets = { saved, pending: ctx.secrets, change: (k, v) => (ctx.secrets[k] = v) };
    const form = renderForm(m.config, cur.config || {}, (v) => (cur.config = v), undefined, secrets);
    out.push(group(t("Options"), null, h("div", { class: "as-row as-form" }, form.el)));
  }
  if (slot === "assistant" && m.permissions?.share) {
    const rows = [];
    const toggle = (id) => {
      const box = h("input", { type: "checkbox", class: "f-switch", checked: (cur.share || []).includes(id) });
      box.onchange = () => {
        const set = new Set(cur.share || []);
        if (box.checked) set.add(id);
        else set.delete(id);
        cur.share = [...set];
      };
      return box;
    };
    // Each mini app that shares, as its own instance (`@app:<plugin>`, bridge.rs app_cards): one
    // that shares full texts (share.text, Notes) says so, and its cards on the pages are not listed.
    for (const [pid, am] of Object.entries(s.plugins || {})) {
      // Named as the app is everywhere else (the launcher, the palette, Settings › Services & commands): Lịch
      // âm, not its package's name.
      const app = am?.share && (am.contributes?.apps || []).find((a) => a && a.widget != null && a.screen?.entry);
      if (!app) continue;
      const full = am.share.text != null;
      const name = text(app.name) || text(am.name) || pid;
      const what = text(am.share.text) || text(am.share.summary);
      const said = full ? t("{what}. Sends the full text of what you mark to the AI service with each question.", { what }) : text(am.share.summary) || t("Its summary");
      rows.push(item(t("{name} · App", { name }), said, toggle(`@app:${pid}`)));
    }
    for (const [pi, page] of (s.config?.pages || []).entries()) {
      for (const w of page.widgets || []) {
        const wm = s.plugins?.[w.plugin];
        if (!wm?.share || wm.share.text != null || !w.id) continue;
        rows.push(item(`${w.title || text(wm.name)} · ${page.name || t("Page {n}", { n: pi + 1 })}`, text(wm.share.summary) || t("Its summary"), toggle(w.id)));
      }
    }
    out.push(group(t("What the assistant can see"),
      t("Off for every widget and app until you turn it on. A widget gives only the short summary it writes; an app that says so gives the full text of what you mark in it. Never their settings, keys or anything else. What you allow goes with your questions to the AI service you set up above."),
      ...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("No widget or app shares anything yet."))])));
  }
  return out;
}

/**
 * The pets to pick from, a card each in a row that scrolls sideways: None first, then each
 * installed pet with its preview (`contributes.pets[].preview`, else its icon), and a card that
 * opens the Gallery's Pets. A radio group: arrows move, the one chosen is pressed.
 */
function album(all, shown, choose, nameOf, entryOf, base, openGallery) {
  // The one chosen takes Tab; None when what is saved is not installed.
  const current = all.some(([pid]) => pid === shown) ? shown : "";
  const card = (value, label, art) => {
    const on = value === current;
    const pick = () => {
      if (on) return;
      // The page is built again: the one picked keeps the focus a key or a click gave it.
      refocus = value;
      choose(value);
    };
    const b = h("button", { type: "button", class: `pet-card${on ? " on" : ""}`, role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", "data-pet": value, onclick: pick },
      h("span", { class: "pet-art" }, art), h("span", { class: "pet-name" }, label));
    byValue.set(value, b);
    return b;
  };
  const byValue = new Map();
  const art = (pid, x) => {
    const file = entryOf(x).preview;
    if (file && base) return h("img", { src: `${base}/${pid}/${String(file).replace(/^\/+/, "")}`, alt: "", loading: "lazy", draggable: "false" });
    return h("span", { class: "pet-icon", "aria-hidden": "true" }, text(x.icon) || nameOf(x).slice(0, 1).toUpperCase());
  };
  const cards = [card("", t("None"), h("span", { class: "pet-icon pet-none", "aria-hidden": "true" }, "∅")),
    ...all.map(([pid, x]) => card(pid, nameOf(x), art(pid, x)))];
  const more = h("button", { type: "button", class: "pet-card pet-more", onclick: () => openGallery?.("pets") },
    h("span", { class: "pet-art" }, h("span", { class: "pet-icon", "aria-hidden": "true" }, "+")), h("span", { class: "pet-name" }, t("More in the Gallery")));
  const row = h("div", { class: "pet-album", role: "radiogroup", "aria-label": t("Pet") }, ...cards, more);
  row.addEventListener("keydown", (e) => {
    const i = cards.indexOf(document.activeElement);
    if (i < 0) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    cards[(i + step + cards.length) % cards.length].click();
  });
  if (refocus != null) {
    const back = byValue.get(refocus);
    refocus = null;
    // Once the page is in the document (build appends it after this returns).
    if (back && typeof requestAnimationFrame === "function") requestAnimationFrame(() => back.isConnected && (back.focus({ preventScroll: true }), back.scrollIntoView({ block: "nearest", inline: "nearest" })));
  }
  return h("div", { class: "as-row as-album" },
    h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Pet")),
      h("div", { class: "as-desc" }, all.length ? t("Who lives on your desktop.") : t("None is installed yet. Find one in the Gallery."))),
    row);
}

/** The pet a click or a key just picked, to give the focus back to once the page is built again. */
let refocus = null;

/**
 * What Settings' Save writes for the pet (app-settings.js ops): `/pet` as the page left
 * it, or nothing when it is as saved. Its keys go with petKeys once that is written.
 */
export function petOps(ctx) {
  const c = ctx.draft;
  const slot = ctx.slot;
  if (!c || !slot) return [];
  const value = c.plugin ? Object.fromEntries(Object.entries({ plugin: c.plugin,
    config: c.config && Object.keys(c.config).length ? c.config : undefined, share: c.share?.length ? c.share : undefined, hidden: c.hidden || undefined,
    frameOnly: (slot === "pet" && c.frameOnly) || undefined })
    .filter(([, v]) => v !== undefined)) : undefined;
  const was = ctx.s.config?.[slot];
  if (JSON.stringify(value ?? null) === JSON.stringify(was ?? null)) return [];
  return [value ? { op: "set", path: `/${slot}`, value } : { op: "remove", path: `/${slot}` }];
}

/** Whether a key was typed on the page and not saved yet. */
export const petKeysPending = (ctx) => Object.values(ctx.secrets || {}).some((v) => v !== undefined);

/** The keys typed on the page, to Credential Manager (`@pet`, `@assistant`), after Save wrote glyx.yml. */
export async function petKeys(ctx) {
  const keys = Object.fromEntries(Object.entries(ctx.secrets || {}).filter(([, v]) => v !== undefined));
  if (Object.keys(keys).length && ctx.draft?.plugin && ctx.slot) await ctx.env.invoke("secret_set", { widgetId: SLOTS[ctx.slot].id, values: keys });
  ctx.secrets = {};
}
