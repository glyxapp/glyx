// Profiles (docs/profiles.md): groups of pages, each the computer that made it's. The profile
// shown is the profile of the page open, so nothing else is remembered: a page names its profile
// (`pages[].profile`), and one with none, or with one not in `profiles`, is in the first. No DOM
// here: tabs.js and profile-menu.js draw them, moments.js opens them.

import { t } from "./i18n.js";

/** The profiles of `layout`: those in glyx.yml, or one, Main (id ""), holding every page. */
export function profilesOf(layout) {
  const list = layout?.profiles || [];
  return list.length ? list : [{ id: "", name: t("Main") }];
}

/** The id of page `pi`'s profile: its own when glyx.yml has it, else the first one's. */
export function profileOf(layout, pi) {
  const list = profilesOf(layout);
  const id = layout?.pages?.[pi]?.profile;
  return list.some((p) => p.id === id) ? id : list[0].id;
}

/** The indexes of the pages in profile `id`, in their order. */
export function pagesIn(layout, id) {
  return (layout?.pages || []).map((_, i) => i).filter((i) => profileOf(layout, i) === id);
}

/**
 * A profile's name as this computer (`computer`, its Windows name) shows it: another computer's
 * has that computer's name before it (docs/profiles.md §4.3).
 */
export function profileName(p, computer) {
  const other = p?.device && computer && p.device.toLowerCase() !== String(computer).toLowerCase();
  return other ? `${p.device} · ${p.name}` : p?.name || "";
}

/** The page last open in each profile, by name, in this session (docs/profiles.md §4.2). */
const lastOpen = new Map();

/** Notes page `pi` as the one last open in its profile. */
export function rememberPage(layout, pi) {
  const page = layout?.pages?.[pi];
  if (page) lastOpen.set(profileOf(layout, pi), page.name);
}

/** The page to open for profile `id`: the one last open in it, else its first; -1: it has none. */
export function pageToOpen(layout, id) {
  const mine = pagesIn(layout, id);
  const last = lastOpen.get(id);
  return mine.find((i) => layout.pages[i].name === last) ?? mine[0] ?? -1;
}

/** A new profile id none of `taken` has: `p-` and five letters or digits, as widget ids are made. */
export function newProfileId(taken = []) {
  const have = new Set(taken);
  for (;;) {
    const id = `p-${Math.random().toString(36).slice(2, 7).padEnd(5, "0")}`;
    if (!have.has(id)) return id;
  }
}

/**
 * What writes the profiles glyx.yml has only implicitly (one Main holding every page) before one
 * is added or renamed: Main (named `name`), made on `computer`, and the patches that put every
 * page in it, so another computer that gets these pages does not mix them with its own
 * (docs/profiles.md §4.2). `config` is the file's. Returns { main, ops }, or null when glyx.yml
 * has profiles already.
 */
export function writeMain(config, computer, name = t("Main")) {
  if ((config.profiles || []).length) return null;
  const main = { id: newProfileId(), name, ...(computer ? { device: computer } : {}) };
  return { main, ops: (config.pages || []).map((_, i) => ({ op: "set", path: `/pages/${i}/profile`, value: main.id })) };
}
