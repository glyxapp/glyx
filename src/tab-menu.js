// The right-click menu of a page's tab (main.js): Rename, Grid… (Edit layout on it), the skin of the page
// (pages[].theme.skin, docs/themes.md §6), the app's skin when it has none, Delete page,
// Only on this computer (pages[].sync: false, docs/sync.md §6.4), and Move to profile
// (pages[].profile, docs/profiles.md §4.2).

import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { edit, removePage } from "./config.js";
import { ask } from "./dialog.js";
import { t } from "./i18n.js";
import { SKINS, DEFAULT_SKIN, skinOf } from "./themes/index.js";

/**
 * Opens the menu under `tab`. `page` is the page in the layout, `appSkin` the app's skin id;
 * `rename()`, `skin(id)` (null: the app's), `remove()` (null: not offered) and `keepHere(on)` do what is chosen. Arrows move in it, Esc closes
 * it, and the focus goes back to the tab. `profiles`: the other profiles { id, name }, which
 * `moveTo(id)` moves the page to. `grid()` opens Edit layout on the page, at its grids.
 */
export function openTabMenu(tab, { page, appSkin, rename, skin, remove, keepHere, grid, profiles = [], moveTo }) {
  const own = page.theme?.skin || null;
  const app = skinOf(appSkin || DEFAULT_SKIN);
  const item = menuItem;
  // Each skin with its icon, as in the skin picker of Settings (app-settings.js skinIcon).
  const radio = (id, name) => {
    const b = item(name, () => id !== own && skin(id), { role: "menuitemradio", "aria-checked": String(id === own) });
    const k = id && skinOf(id);
    if (k) b.prepend(h("span", { class: "as-skin-ico small", "aria-hidden": "true", style: `--fg:${k.swatches[0]};--bg:${k.swatches[2]}` }, k.icon));
    return b;
  };
  const items = [
    item(t("Rename"), rename, { icon: "edit" }),
    // In Edit layout, where the page is seen on it before anything is saved.
    grid ? item(t("Grid…"), grid, { icon: "layout" }) : "",
    // It asks before anything goes; the only page cannot be deleted.
    remove ? item(t("Delete page…"), remove, { class: "am-item danger", icon: "m-trash" }) : "",
    h("div", { class: "am-sep" }),
    // Not shared with the other computers that share the dashboard.
    ...(keepHere ? [item(t("Only on this computer"), () => keepHere(page.sync !== false), { role: "menuitemcheckbox", "aria-checked": String(page.sync === false) }),
      h("div", { class: "am-sep" })] : []),
    ...(profiles.length && moveTo ? [h("div", { class: "am-head" }, t("Move to profile")), ...profiles.map((p) => item(p.name, () => moveTo(p.id))),
      h("div", { class: "am-sep" })] : []),
    h("div", { class: "am-head" }, t("Skin of this page")),
    radio(null, t("Same as the app ({name})", { name: app.name })),
    ...SKINS.map((k) => radio(k.id, k.name)),
  ];
  // Under its tab, scrolling in the room below it; the skin the page has is the row in focus.
  // Closed from the keyboard (Esc, or an item chosen), the focus goes back to the tab.
  popMenu(items, { anchor: tab, flip: false, cls: "tab-menu", first: "[aria-checked=true]", returnTo: tab });
}

/** Keeps page `pi` of `pages` on this computer only (`sync: false` in glyx.yml), or shares it again. */
export function setPageOwn(pages, pi, env, on) {
  const page = pages[pi];
  return edit(env, (s) => {
    if (s?.config.pages?.[pi]?.name !== page?.name) return env.notify(t("Page \"{name}\" was changed in glyx.yml in the meantime.", { name: page?.name })), false;
    return [on ? { op: "set", path: `/pages/${pi}/sync`, value: false } : { op: "remove", path: `/pages/${pi}/sync` }];
  });
}

/** Moves page `pi` of `pages` to profile `id` (`profile` in glyx.yml). */
export function setPageProfile(pages, pi, env, id) {
  const page = pages[pi];
  return edit(env, (s) => {
    if (s?.config.pages?.[pi]?.name !== page?.name) return env.notify(t("Page \"{name}\" was changed in glyx.yml in the meantime.", { name: page?.name })), false;
    if (!(s.config.profiles || []).some((p) => p.id === id)) return null;
    return [{ op: "set", path: `/pages/${pi}/profile`, value: id }];
  });
}

/**
 * Deletes page `pi` of `pages` from glyx.yml after asking, as the layout editor's × does: what its
 * widgets stored stays in Settings › Widget data. The last page cannot go. `env`: settingsEnv
 * (invoke, notify); `shift()` moves the page shown off it and returns how to move it back.
 */
export async function deletePage(pages, pi, env, shift) {
  const page = pages[pi];
  if (!page || pages.length < 2) return;
  const n = (page.widgets || []).length;
  const q = !n ? t("Delete page \"{name}\"?", { name: page.name })
    : n === 1 ? t("Delete page \"{name}\" and its widget? What the widget stored stays in Settings › Widget data.", { name: page.name })
    : t("Delete page \"{name}\" and its {n} widgets? What the widgets stored stays in Settings › Widget data.", { name: page.name, n });
  if ((await ask(q, [[t("Delete"), "danger", true], [t("Keep"), "", false]])) !== true) return;
  // The page is found by its place in glyx.yml, which is only right while it still has its name there.
  // A widget shown again on another page moves there (config.js removePage).
  const opsIn = (s) => (s?.config.pages?.[pi]?.name === page.name && s.config.pages.length > 1 ? removePage(s, pi) : null);
  const gone = () => env.notify(t("Page \"{name}\" was changed in glyx.yml in the meantime; it was not deleted.", { name: page.name }));
  let back = null;
  // Built again on the file as it is when another save came between (config.js edit).
  const ok = await edit(env, (s) => {
    const ops = opsIn(s);
    if (!ops) return gone(), false;
    back ??= shift();
    return ops;
  });
  if (!ok) back?.();
}
