// Which instance opens a mini app's screen (docs/extension-kinds.md §3.6): the app's first card
// running on the pages when there is one, else the app's own instance, `@app:<plugin>`, which the
// host runs for every installed app that has a card (state.rs build_apps, layout_get "apps"), with
// its manifest's defaults. Pure: no DOM, no Tauri, so every entry point's choice (the launcher,
// the palette, a glyx://app link, the windows reopened at start, the jump list) can be tested,
// and app_launch.rs makes the same one.

import { t } from "./i18n.js";

export const APP_PREFIX = "@app:";

/** Whether `id` is a mini app's own instance, not a widget on a page. */
export const isOwnApp = (id) => String(id).startsWith(APP_PREFIX);

const widgetsOf = (layout) => (layout?.pages || []).flatMap((p) => (p.widgets || []).map((w) => ({ ...w, page: p.name })));

/** Running cards of `plugin`'s app on the pages, in page order: [{ ...cfg, page }] (layout_get gives "app" only to running, not hidden, cards). */
export function cardsOf(layout, plugin) {
  return widgetsOf(layout).filter((w) => w.plugin === plugin && w.app && !w.hidden);
}

/** The app's own instance (layout.apps), running (with "app") or blocked (with "error"), else null. */
export const ownOf = (layout, plugin) => (layout?.apps || []).find((a) => a.plugin === plugin) || null;

/**
 * What opens `plugin`'s app: `{ id, card: true }` its first card, `{ id, card: false }` its own
 * instance, `{ error, name }` when that needs setup, or null (not an installed app with a card).
 */
export function appTarget(layout, plugin) {
  const card = cardsOf(layout, plugin)[0];
  if (card) return { id: card.id, card: true };
  const own = ownOf(layout, plugin);
  if (own?.app) return { id: own.id, card: false };
  if (own?.error) return { error: own.error, name: own.title || plugin };
  return null;
}

/**
 * Where a command of `plugin`'s package runs (docs/extension-kinds.md §5): `{ id }` its first
 * widget on the pages that runs (not turned off, not blocked, with a page; a plain widget too),
 * else `{ id, own: true }` its app's own instance, `{ error, name }` when that needs setup, or null
 * (no widget of it to run in: add one first).
 */
export function commandTarget(layout, plugin) {
  const w = widgetsOf(layout).find((x) => x.plugin === plugin && !x.hidden && !x.error && x.src);
  if (w) return { id: w.id };
  const own = ownOf(layout, plugin);
  if (own?.app && own.src) return { id: own.id, own: true };
  if (own?.error) return { error: own.error, name: own.title || plugin };
  return null;
}

/** The config of `id` as layout_get gives it: a card on the pages or an app's own instance; else null. */
export function appCfg(layout, id) {
  return widgetsOf(layout).find((w) => w.id === id) || (layout?.apps || []).find((a) => a.id === id) || null;
}

/**
 * The instance to open a window kept from last time in (`{ plugin, widget }`, screen.rs
 * to_reopen): its widget while that is still a running card, else what opens the app now (a
 * window kept as the app's own instance opens on its card once it has one); null when nothing
 * does (uninstalled, needs setup), or the id is another plugin's widget now (renumbered). Must
 * agree with app_launch.rs reopened.
 */
export function reopenTarget(layout, entry) {
  const plugin = String(entry?.plugin || "");
  const widget = String(entry?.widget || "");
  const cfg = widget ? appCfg(layout, widget) : null;
  if (cfg ? cfg.plugin !== plugin : isOwnApp(widget) && widget !== APP_PREFIX + plugin) return null;
  // Kept as the app's own instance: its card now when one was added since, with the options the
  // user gave it there.
  if (isOwnApp(widget)) return appTarget(layout, plugin)?.id || null;
  if (cfg?.app && !cfg.hidden) return cfg.id;
  return (plugin && appTarget(layout, plugin)?.id) || null;
}

/**
 * Where glyx.yml keeps the options of `id` when it is an app's own instance (settings.js
 * saveWidget, docs/extension-kinds.md §3.6): `{ base: "/apps/<plugin>", widget }`, `widget` its
 * entry there with `id` (so no id is written into it), `{ config: {} }` until it saved some;
 * else null. `config`: glyx.yml as settings_get reads it. A patch made from `base` creates
 * `apps:` and the entry as it sets them (settings/patch.rs).
 */
export function appAt(config, id) {
  if (!isOwnApp(id)) return null;
  const plugin = String(id).slice(APP_PREFIX.length);
  if (!plugin) return null;
  const entry = config?.apps?.[plugin];
  const base = `/apps/${plugin.replace(/~/g, "~0").replace(/\//g, "~1")}`;
  return { base, widget: { config: {}, ...(entry && typeof entry === "object" ? entry : {}), id } };
}

/** The ids whose screens stay open across a reload: every widget on the pages (hidden too), and the own instances that run. */
export function screenIds(layout) {
  const ids = new Set(widgetsOf(layout).map((w) => w.id));
  for (const a of layout?.apps || []) if (a.app) ids.add(a.id);
  return ids;
}

/**
 * What a new layout means for an open screen of instance `id` that read its options at `rev`
 * (configRev): "close" when the widget left glyx.yml or the own instance stopped (uninstalled,
 * needs setup), "config" when its options changed (a date the screen added, saved to `apps:` or
 * to the card), else null.
 */
export function screenFate(layout, id, rev) {
  if (!screenIds(layout).has(id)) return "close";
  const now = appCfg(layout, id)?.configRev;
  return now !== undefined && now !== rev ? "config" : null;
}

/** The taskbar's jump list: the apps with a card, in page order, then those that open on their own instance; each once: [{ plugin, name }]. */
export function jumpApps(layout) {
  const seen = new Map();
  for (const w of widgetsOf(layout)) if (w.app && !w.hidden && !seen.has(w.plugin)) seen.set(w.plugin, w.app.name);
  for (const a of layout?.apps || []) if (a.app && !seen.has(a.plugin)) seen.set(a.plugin, a.app.name);
  return [...seen].map(([plugin, name]) => ({ plugin, name }));
}

/**
 * The palette's "Open <app>" rows, one per app in layout.apps (every installed app with a card):
 * `{ plugin, name, id, note, disabled }`, id its first card's, else its own instance's. `label`
 * turns a manifest text (a string or one per language) into words.
 */
export function appCommands(layout, label = (v) => (typeof v === "string" ? v : "")) {
  return (layout?.apps || []).map((a) => {
    const target = appTarget(layout, a.plugin);
    const card = cardsOf(layout, a.plugin)[0];
    const name = label(card?.app?.name ?? a.app?.name) || a.title || a.plugin;
    if (target?.id) return { plugin: a.plugin, name, id: target.id, note: target.card ? t("Mini app") : t("Mini app, no card on a page"), disabled: false };
    return { plugin: a.plugin, name, id: null, note: t("Needs setup: add its widget"), disabled: true };
  });
}

/**
 * A card of `plugin` on the pages of glyx.yml (`pages`: settings_get's config.pages) whose options
 * hold `config` (each of its keys the same; an empty one: a card with no options), not turned off:
 * `{ id, page }` (the page's index), or null. host.addCard asks before it adds a second (add-card.js).
 */
export function findCard(pages, plugin, config) {
  const want = Object.entries(config && typeof config === "object" ? config : {});
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const [page, p] of (Array.isArray(pages) ? pages : []).entries()) {
    for (const w of p?.widgets || []) {
      if (w?.plugin !== plugin || w.hidden || !w.id) continue;
      const has = w.config && typeof w.config === "object" ? w.config : {};
      if (want.length ? want.every(([k, v]) => same(has[k], v)) : !Object.keys(has).length) return { id: String(w.id), page };
    }
  }
  return null;
}

/** A new widget id for `plugin` that is not in `taken` (config.js takenIds): "<last part>-<n>", as Add widget names them. */
export function freeId(taken, plugin) {
  const used = new Set(taken || []);
  const short = String(plugin).split(".").pop();
  let n = 1;
  while (used.has(`${short}-${n}`)) n++;
  return `${short}-${n}`;
}
