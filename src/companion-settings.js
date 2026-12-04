// Settings › Companion and Settings › Assistant (docs/extension-kinds.md §4, docs/assistant.md §5):
// the pet that lives on the dashboard, and apart from it the assistant in its drawer; each with its
// options and keys, and for the assistant the widgets it may read. Pages of app-settings.js (their
// `ctx`: { s, env, build, group, item, slot, draft, secrets }), saved with the panel's Save
// (companionOps, companionKeys).

import { h } from "./dom.js";
import { renderForm } from "./form.js";
import { text } from "./text.js";
import { t } from "./i18n.js";

const isAssistant = (m) => m?.contributes?.companions?.[0]?.class === "assistant";

/** The two places: the key in glyx.yml, the instance its keys are saved under, which packages go there. */
const SLOTS = {
  companion: { id: "@companion", fits: (m) => !isAssistant(m) },
  assistant: { id: "@assistant", fits: isAssistant },
};

/** Settings › Companion: a pet, a character on the dashboard (an assistant is in its own page). */
export const companionPage = (ctx) => slotPage(ctx, "companion");

/** Settings › Assistant: the assistant in its drawer, its AI and keys, and what it may read. */
export const assistantPage = (ctx) => slotPage(ctx, "assistant");

function slotPage(ctx, slot) {
  const { s, group, item } = ctx;
  ctx.slot = slot;
  const all = Object.entries(s.plugins || {}).filter(([, m]) => Array.isArray(m.kinds) && m.kinds.includes("companion") && SLOTS[slot].fits(m));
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
  const nameOf = (x) => text(x.contributes?.companions?.[0]?.name) || text(x.name);
  let control;
  if (slot === "assistant" && all.length === 1) {
    // One assistant installed (Glyx's own): on or off.
    control = h("input", { type: "checkbox", class: "f-switch", checked: shown === all[0][0] });
    control.onchange = () => choose(control.checked ? all[0][0] : "");
  } else {
    control = h("select", { class: "f-input", "aria-label": slot === "assistant" ? t("Assistant") : t("Companion") },
      h("option", { value: "" }, t("None")), ...all.map(([pid, x]) => h("option", { value: pid, selected: pid === shown }, nameOf(x))));
    control.onchange = () => choose(control.value);
  }
  const out = slot === "assistant"
    ? [group(null, t("An assistant that answers your questions in a drawer on the right: ✦ in the title bar, or Ctrl+J. It uses the AI service and the key you set here."),
      item(t("Assistant"), all.length ? (all.length === 1 ? t("Show ✦ and answer in the drawer.") : t("Which assistant answers.")) : t("None is installed. Look in the Gallery."), control))]
    : [group(null, t("A character that lives on the dashboard, over the cards. It takes the pointer only where it is drawn; everywhere else you use the dashboard as before."),
      item(t("Companion"), all.length ? t("Who lives on your dashboard. More are in the Gallery.") : t("None is installed. Look in the Gallery."), control))];
  if (!m) return out;
  if (!m) return out;
  if (Object.keys(m.config || {}).length) {
    const saved = s.secrets?.[SLOTS[slot].id] || [];
    const secrets = { saved, pending: ctx.secrets, change: (k, v) => (ctx.secrets[k] = v) };
    const form = renderForm(m.config, cur.config || {}, (v) => (cur.config = v), undefined, secrets);
    out.push(group(t("Options"), null, h("div", { class: "as-row as-form" }, form.el)));
  }
  if (m.permissions?.share) {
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
      // Named as the app is everywhere else (the launcher, the palette, Settings › Plugins): Lịch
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
 * What Settings' Save writes for the companion (app-settings.js ops): `/companion` as the page left
 * it, or nothing when it is as saved. Its keys go with companionKeys once that is written.
 */
export function companionOps(ctx) {
  const c = ctx.draft;
  const slot = ctx.slot;
  if (!c || !slot) return [];
  const value = c.plugin ? Object.fromEntries(Object.entries({ plugin: c.plugin, where: c.where && c.where !== "dashboard" ? c.where : undefined,
    config: c.config && Object.keys(c.config).length ? c.config : undefined, share: c.share?.length ? c.share : undefined, hidden: c.hidden || undefined })
    .filter(([, v]) => v !== undefined)) : undefined;
  const was = ctx.s.config?.[slot];
  if (JSON.stringify(value ?? null) === JSON.stringify(was ?? null)) return [];
  return [value ? { op: "set", path: `/${slot}`, value } : { op: "remove", path: `/${slot}` }];
}

/** Whether a key was typed on the page and not saved yet. */
export const companionKeysPending = (ctx) => Object.values(ctx.secrets || {}).some((v) => v !== undefined);

/** The keys typed on the page, to Credential Manager (`@companion`, `@assistant`), after Save wrote glyx.yml. */
export async function companionKeys(ctx) {
  const keys = Object.fromEntries(Object.entries(ctx.secrets || {}).filter(([, v]) => v !== undefined));
  if (Object.keys(keys).length && ctx.draft?.plugin && ctx.slot) await ctx.env.invoke("secret_set", { widgetId: SLOTS[ctx.slot].id, values: keys });
  ctx.secrets = {};
}
