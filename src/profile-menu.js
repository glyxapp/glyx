// The profile button's menu (tabs.js, docs/profiles.md §4.2): each profile, choosing one opens
// its page last open (else its first); New profile… (with an empty page, opened, its name then
// typed in place of the button); Rename profile…; Delete profile… (its pages move to another,
// no widget is lost). What they change is written to glyx.yml at once (config.js edit).

import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { edit } from "./config.js";
import { ask } from "./dialog.js";
import { t } from "./i18n.js";
import { dash, board } from "./dash-state.js";
import { profilesOf, profileOf, pagesIn, profileName, pageToOpen, newProfileId, writeMain } from "./profiles.js";
import { addPageIn, whenLoaded } from "./tabs.js";

/** Opens the menu under the profile button `btn`. `env`: { invoke, notify }; `renderTabs()` draws the title bar's tabs again. */
export function openProfileMenu(btn, { env, renderTabs }) {
  const layout = dash.layout;
  const list = profilesOf(layout);
  const shown = profileOf(layout, dash.pageIndex);
  const items = [
    ...list.map((p) => menuItem(profileName(p, layout.computer), () => p.id !== shown && openProfile(p.id, env),
      { role: "menuitemradio", "aria-checked": String(p.id === shown) })),
    h("div", { class: "am-sep" }),
    menuItem(t("New profile…"), () => addProfile(env, renderTabs), { icon: "plus" }),
    menuItem(t("Rename profile…"), () => renameProfile(btn, shown, env, renderTabs), { icon: "edit" }),
    // It asks before anything goes; the only profile cannot be deleted.
    list.length > 1 ? menuItem(t("Delete profile…"), () => deleteProfile(shown, env), { class: "am-item danger", icon: "m-trash" }) : "",
  ];
  popMenu(items, { anchor: btn, flip: false, cls: "profile-menu", first: "[aria-checked=true]", returnTo: btn });
}

/** Opens profile `id`: its page last open, else its first; one with no page (another computer's pages not here yet) is given one. */
export async function openProfile(id, env) {
  const at = pageToOpen(dash.layout, id);
  if (at >= 0) return board.showPage(at);
  const made = await addPageIn(env, id);
  if (made) whenLoaded(made);
}

/** Writes a new profile, made on this computer, with an empty page; opens it and lets the user name it. */
export async function addProfile(env, renderTabs) {
  const computer = dash.layout.computer || "";
  let made = null;
  const page = await addPageIn(env, null, (s) => {
    const first = writeMain(s.config, computer);
    const all = first ? [first.main] : s.config.profiles;
    let n = all.length + 1;
    while (all.some((p) => p.name === t("Profile {n}", { n }))) n++;
    made = { id: newProfileId(all.map((p) => p.id)), name: t("Profile {n}", { n }), ...(computer ? { device: computer } : {}) };
    const ops = first ? [...first.ops, { op: "set", path: "/profiles", value: [first.main, made] }] : [{ op: "insert", path: "/profiles/-", value: made }];
    return { ops, profile: made.id };
  });
  if (page) whenLoaded(page, () => renameProfile(document.getElementById("profileBtn"), made.id, env, renderTabs));
}

/** Swaps the profile button for a text box; Enter or leaving it saves the name of profile `id`, Esc keeps the old one. */
export function renameProfile(btn, id, env, renderTabs) {
  const p = profilesOf(dash.layout).find((x) => x.id === id);
  if (!btn || !p) return;
  const old = p.name;
  const input = h("input", { class: "f-input etab-input prof-input", value: old, "aria-label": t("Profile name") });
  let done = false;
  dash.renamingProfile = true;
  const finish = async (keep) => {
    if (done) return;
    done = true;
    dash.renamingProfile = false;
    input.replaceWith(btn);
    const name = input.value.trim();
    if (!keep || !name || name === old) return renderTabs();
    p.name = name;
    renderTabs();
    const ok = await edit(env, (s) => {
      // The one profile glyx.yml has only implicitly: written now, with the name typed.
      const first = writeMain(s.config, dash.layout.computer || "", name);
      if (first) return id === "" ? [{ op: "set", path: "/profiles", value: [first.main] }, ...first.ops] : null;
      const k = s.config.profiles.findIndex((x) => x.id === id);
      return k < 0 ? null : [{ op: "set", path: `/profiles/${k}/name`, value: name }];
    });
    if (!ok) {
      p.name = old;
      renderTabs();
    }
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  btn.replaceWith(input);
  input.focus();
  input.select();
}

/**
 * Deletes profile `id` from glyx.yml after asking: its pages move to the first other profile, and
 * the moments that opened it no longer name a profile. The only profile cannot go.
 */
export async function deleteProfile(id, env) {
  const list = dash.layout.profiles || [];
  const p = list.find((x) => x.id === id);
  const to = list.find((x) => x.id !== id);
  if (!p || !to) return;
  const n = pagesIn(dash.layout, id).length;
  const v = { name: p.name, to: profileName(to, dash.layout.computer), n };
  const q = !n ? t("Delete profile \"{name}\"?", v)
    : n === 1 ? t("Delete profile \"{name}\"? Its page moves to {to}; no widget is lost.", v)
    : t("Delete profile \"{name}\"? Its {n} pages move to {to}; no widget is lost.", v);
  if ((await ask(q, [[t("Delete"), "danger", true], [t("Keep"), "", false]])) !== true) return;
  return edit(env, (s) => {
    const profiles = s.config.profiles || [];
    const k = profiles.findIndex((x) => x.id === id);
    const target = profiles.find((x) => x.id !== id);
    if (k < 0 || !target) return null;
    const known = new Set(profiles.map((x) => x.id));
    // A page naming no profile, or one not there, is in the first.
    const inIt = (page) => (known.has(page.profile) ? page.profile === id : profiles[0].id === id);
    const ops = [{ op: "remove", path: `/profiles/${k}` }];
    (s.config.pages || []).forEach((page, i) => inIt(page) && ops.push({ op: "set", path: `/pages/${i}/profile`, value: target.id }));
    (s.config.moments || []).forEach((m, i) => m.profile === id && ops.push({ op: "remove", path: `/moments/${i}/profile` }));
    return ops;
  });
}
