// Moments (docs/moments.md): the day as a row of moments, each from its time until the next one.
// Which one runs now, what to do when another starts, and the theme it makes with the app's and
// the page's. No DOM here: main.js acts on what these say.

import { skinOf, togglePreset } from "./themes/index.js";
import { pagesIn, pageToOpen } from "./profiles.js";

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const NAMED = { every: [0, 1, 2, 3, 4, 5, 6], weekdays: [0, 1, 2, 3, 4], weekend: [5, 6] };

/** Minutes after midnight of "HH:MM", or null. */
export function minuteOf(at) {
  const m = /^(\d\d):(\d\d)$/.exec(String(at ?? ""));
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}

/** The days a moment runs on, as indexes of WEEKDAYS (0 is Monday). */
export function daysOf(moment) {
  const d = moment?.days ?? "every";
  if (Array.isArray(d)) return new Set(d.map((x) => WEEKDAYS.indexOf(x)).filter((i) => i >= 0));
  return new Set(NAMED[d] ?? []);
}

/** Monday 0 … Sunday 6. */
const weekday = (date) => (date.getDay() + 6) % 7;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The moment running at `now` (docs/moments.md §4): the latest one today that has started; before
 * the first of today, the last one of the nearest earlier day that has any (so Night runs on past
 * midnight). `key` is the same for as long as that run lasts. Null without moments.
 * @returns {{ moment: object, index: number, start: Date, key: string } | null}
 */
export function activeMoment(moments, now = new Date()) {
  const list = (moments || []).map((m, i) => ({ m, i, min: minuteOf(m.at), days: daysOf(m) })).filter((x) => x.min !== null && x.days.size);
  if (!list.length) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Back as far as the same weekday a week ago, for a moment that runs one day a week.
  for (let back = 0; back <= 7; back++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const wd = weekday(day);
    let best = null;
    for (const x of list) {
      if (!x.days.has(wd) || (back === 0 && x.min > nowMin)) continue;
      if (!best || x.min > best.min) best = x;
    }
    if (best) {
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(best.min / 60), best.min % 60);
      return { moment: best.m, index: best.i, start, key: `${ymd(day)}@${best.m.at}#${best.i}` };
    }
  }
  return null;
}

/**
 * The page moment `m` opens in `layout` ({ pages, profiles }), or -1. With a profile glyx.yml
 * has (docs/profiles.md §5): its page by name, else its page last open, else its first. Without
 * one: its page by name in whatever profile.
 */
export function momentPage(m, layout) {
  const pages = layout.pages || [];
  if (m?.profile && (layout.profiles || []).some((p) => p.id === m.profile)) {
    const named = m.page ? pagesIn(layout, m.profile).find((i) => pages[i].name === m.page) : undefined;
    return named ?? pageToOpen(layout, m.profile);
  }
  return m?.page ? pages.findIndex((p) => p.name === m.page) : -1;
}

/**
 * What to do about the moment running at `now` (docs/moments.md §5), given the run acted on
 * `last` (undefined at launch) and the page `shown`: null when nothing changed, or when its page
 * must wait (`busy`: Edit layout or Focus). Else `key` to remember, `page` to open (null: stay)
 * and `say`, a line for the toast when it started while Glyx was running. `profiles`: those of
 * glyx.yml, a moment opening one (docs/profiles.md §5).
 */
export function momentStep({ moments, pages, profiles = [], last, shown, busy, now = new Date() }) {
  const run = activeMoment(moments, now);
  const key = run?.key ?? null;
  if (key === last) return null;
  const at = run ? momentPage(run.moment, { pages, profiles }) : -1;
  if (at >= 0 && busy) return null;
  const page = at >= 0 && at !== shown ? at : null;
  let say = null;
  if (run && last !== undefined) {
    const skin = run.moment.theme?.skin ? skinOf(run.moment.theme.skin).name : null;
    const parts = [page !== null ? `${pages[page].name} page` : null, skin].filter(Boolean);
    say = `${run.moment.name}${parts.length ? ` · ${parts.join(", ")}` : ""}`;
  }
  return { key, page, say };
}

/**
 * The title bar's light/dark button while a moment that sets one runs: the preset to hold until
 * that moment ends, as { key, preset }, nothing written. Null when the moment sets none, and the
 * button does as it always did.
 */
export function holdPreset(moments, held, shown, skin, systemDark, now = new Date()) {
  const run = activeMoment(moments, now);
  const own = run?.moment.theme?.preset;
  if (!own) return null;
  const was = held?.key === run.key ? held.preset : own;
  return { key: run.key, preset: togglePreset(was, shown, null, skin, systemDark)[0] };
}

/**
 * The skin, preset and accent shown (docs/moments.md §5): the app's, under the moment's, under
 * the page's skin. An accent goes with its skin: the moment's when its skin (or, without one, the
 * app's) is the one shown, the app's when nothing else changed the skin. Null accent: the skin's own.
 * `held` is a preset the title bar's button chose for this moment.
 */
export function layered(app, moment, pageSkin, defaultSkin, held = null) {
  const appSkin = app.skin || defaultSkin;
  const base = moment?.skin || appSkin;
  const skin = pageSkin || base;
  const preset = held || moment?.preset || app.preset;
  const accent = moment?.skin ? moment.accent : moment?.accent ?? app.accent;
  return { skin, preset, accent: skin === base ? accent || null : null };
}

/** The moments in the order of the day; one with a time that is not HH:MM goes last. */
export function sortMoments(moments) {
  return [...moments].sort((a, b) => (minuteOf(a.at) ?? 1e9) - (minuteOf(b.at) ?? 1e9));
}
