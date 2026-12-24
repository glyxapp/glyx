// Reading and writing glyx.yml from the shell (docs/settings.md §8): `settings_get` gives the
// config with its revision (`settings_head` the part a small write needs), and changes go back as
// small patches against that revision. Shared by widget settings, app settings, Edit layout and
// the dashboard.

import { ask } from "./dialog.js";
import { t } from "./i18n.js";

/**
 * Where Settings › Diagnostics' "Open settings" goes for a blocked instance (settings/mod.rs
 * `issues.blocked`): the pet and the assistant have a page of their own, a service
 * (`@svc:<plugin>`) is set up in Plugins; only a widget on a page has the widget's drawer.
 */
export function blockedPage(id) {
  if (id === "@pet") return "pet";
  if (id === "@assistant") return "assistant";
  return id.startsWith("@svc:") ? "plugins" : null;
}

/**
 * Ids a new widget may not get: those in glyx.yml and those of removed widgets still in the
 * trash, whose data would otherwise show in it (docs/widget-data.md §8.3), and those the
 * assistant or the pet may read (`assistant.share`, `pet.share`): an id left there by a widget since removed would let
 * the next widget given it share with the assistant without the user turning that on.
 */
export function takenIds(s) {
  const shared = [s.config?.pet?.share, s.config?.assistant?.share].flatMap((x) => (Array.isArray(x) ? x : []));
  return [...(s.widgetIds || []).flat(), ...(s.trashed || []), ...shared.filter((x) => typeof x === "string")];
}

/** What a widget placed again (`use`, docs/profiles.md §6.3) has of its own: its place. */
export const PLACE_KEYS = ["x", "y", "cols", "rows", "fixed", "hidden"];

/** Each widget of `s` with its instance id and place in the file: { pi, wi, id, base, widget }. */
function placed(s) {
  return (s.config?.pages || []).flatMap((p, pi) => (p.widgets || []).map((widget, wi) =>
    ({ pi, wi, id: s.widgetIds?.[pi]?.[wi], base: `/pages/${pi}/widgets/${wi}`, widget })));
}

/** Widget `id` as one of its own, not placed again: { pi, wi, id, base, widget }, or null. */
export function ownerOf(s, id) {
  return placed(s).find((w) => w.id === id && !w.widget.use) || null;
}

/** The places widget `id` is shown again on other pages, in the file's order. */
export function usesOf(s, id) {
  return placed(s).filter((w) => w.widget.use === id);
}

/**
 * The ops that take widget `id` (`at`, one of its own) out of glyx.yml. Shown again on another
 * page, it is not gone: the first of those places becomes the widget, with its options and id (so
 * what it stored and its secrets stay), at that place. `moved` is that place, else null.
 */
export function removeWidget(s, id, at) {
  const [first] = usesOf(s, id);
  if (!first) return { ops: [{ op: "remove", path: at.base }], moved: null };
  const value = { ...at.widget, id };
  for (const k of ["stack", "height", "width"]) delete value[k];
  for (const k of PLACE_KEYS) if (first.widget[k] === undefined) delete value[k]; else value[k] = first.widget[k];
  return { ops: [{ op: "set", path: first.base, value }, { op: "remove", path: at.base }], moved: first };
}

/**
 * The ops that delete page `pi`: each widget of its own on it that another page shows again moves
 * there first (removeWidget), so what it stored stays; then the page goes.
 */
export function removePage(s, pi) {
  const moves = placed(s).filter((w) => w.pi === pi && !w.widget.use && w.id)
    .flatMap((w) => removeWidget({ ...s, config: { ...s.config, pages: s.config.pages.map((p, i) => (i === pi ? { ...p, widgets: [] } : p)) } }, w.id, w).ops)
    .filter((o) => o.op === "set");
  return [...moves, { op: "remove", path: `/pages/${pi}` }];
}

/**
 * `fn` (async) run one at a time: a call while one is under way runs once more after it (one
 * for every call meanwhile), so what an older run read never lands over a newer one.
 */
export function oneAtATime(fn) {
  let running = null;
  let next = null;
  const run = () => {
    if (!running) return (running = fn().finally(() => (running = null)));
    next ??= running.catch(() => {}).then(() => {
      next = null;
      return run();
    });
    return next;
  };
  return run;
}

export async function read(env) {
  try {
    return await env.invoke("settings_get");
  } catch (e) {
    env.notify(t("Cannot read glyx.yml: {error}", { error: e?.message || e }));
    return null;
  }
}

/**
 * What a small write reads first (settings/mod.rs settings_head): `read` without the saved
 * secrets (one Credential Manager read per field) and every plugin's manifest. It has `rev`,
 * `path`, `format`, `config`, `parseError`, `widgetIds`, `trashed` and `commentsWillBeLost`;
 * who needs `plugins`, `secrets`, `adopt` or `issues` reads all of it.
 */
export async function readHead(env) {
  try {
    return await env.invoke("settings_head");
  } catch (e) {
    env.notify(t("Cannot read glyx.yml: {error}", { error: e?.message || e }));
    return null;
  }
}

const COMMENTS = t("Saving from Settings removes the comments in glyx.yml. The current file is kept in glyx.yml.bak and the backup folder.");
const COMMENT_ANSWERS = [[t("Save"), "primary", "once"], [t("Always save"), "", "always"], [t("Cancel"), "", null]];

/**
 * One settings_apply, asking before comments in glyx.yml are dropped. Resolves to { ok }; with
 * `conflict` (the host's error) when the file changed since `rev`, and then with the answer about
 * the comments, for the write that follows.
 */
async function apply(env, rev, ops, dropComments, quick) {
  try {
    await env.invoke("settings_apply", { rev, ops, dropComments, quick });
    return { ok: true };
  } catch (e) {
    if (e?.code === "COMMENTS_WOULD_BE_LOST") {
      const choice = await ask(COMMENTS, COMMENT_ANSWERS);
      return choice ? apply(env, rev, ops, choice, quick) : { ok: false };
    }
    if (e?.code === "CONFLICT") return { ok: false, conflict: e, dropComments };
    env.notify(e?.message || String(e));
    return { ok: false };
  }
}

/**
 * Sends patches, asking before comments in glyx.yml are dropped and retrying once on a
 * concurrent edit when `retry` can place the patches in the new file (its head, as `readHead`
 * gives it). Resolves to true when saved. For patches made before the file was read again (a
 * drawer's draft); a change that can be made from the file as it is goes through `edit`.
 */
export async function commit(env, rev, ops, retry, dropComments = null, quick = false) {
  const r = await apply(env, rev, ops, dropComments, quick);
  if (!r.conflict) return r.ok;
  if (!retry) {
    env.notify(r.conflict.message || String(r.conflict));
    return false;
  }
  const fresh = await env.invoke("settings_head").catch(() => null);
  // `retry` may ask the user first; false means they chose not to save.
  const moved = fresh && (await retry(fresh, ops));
  // No patches left: the file already is as they would make it.
  if (moved?.length === 0) return true;
  if (moved) return commit(env, fresh.rev, moved, null, r.dropComments, quick);
  if (moved !== false) env.notify(t("This widget was changed in glyx.yml at the same time. Open its settings again to see the new version."));
  return false;
}

/**
 * A change to glyx.yml made from the file as it is: reads it, has `build(snapshot)` make the
 * patches, and writes them. `build` (it may be async, and ask the user) returns the patches;
 * `[]` when the file already is as it would make it (true, nothing written); null or false when
 * what it would change is gone or the user said no (false: `build` says why itself). The file
 * changed between the read and the write (CONFLICT): it is read again and `build` runs on the
 * new file, `tries` times, so a save just before (a card let go a moment ago, another window)
 * is kept, not refused; null from `build` then (what it would change went with that other save)
 * is said here. Resolves to whether glyx.yml is as wanted.
 *
 * `opts`: `full` reads all of it (`read`) for a `build` that needs manifests or secrets, else the
 * head (`readHead`); `from` is a snapshot the caller read already (a dialog was open on it), used
 * in place of the first read; `quick` as settings_apply's (a widget's own small edit).
 */
export async function edit(env, build, { full = false, from = null, quick = false, tries = 2 } = {}) {
  const get = full ? read : readHead;
  let dropComments = null;
  let s = from ?? (await get(env));
  for (let left = tries; s; left--) {
    const ops = await build(s);
    if (!ops) {
      if (ops !== false && left < tries) env.notify(t("glyx.yml was changed at the same time, and what this would change is not there now. Nothing was saved."));
      return false;
    }
    if (!ops.length) return true;
    const r = await apply(env, s.rev, ops, dropComments, quick);
    if (!r.conflict) return r.ok;
    if (left <= 0) {
      env.notify(r.conflict.message || String(r.conflict));
      return false;
    }
    dropComments = r.dropComments;
    s = await get(env);
  }
  return false;
}

/**
 * App-level keys (`/window/mode`) that the shell changes at once and saves after: { save, read }.
 * A reload that read glyx.yml before such a save was in it (the save before it had just told of
 * itself) would draw the old value for a moment. `read(get)` is `get()`'s layout with each value
 * whose save was under way at any time during the read put over it. A save refused is let go too:
 * the next read is the file's.
 */
export function appSaves(env) {
  const held = new Map(); // path -> { value }, its latest save under way
  const reads = new Set(); // what each read under way puts over its layout, path -> value
  return {
    async save(path, value) {
      const mine = { value };
      held.set(path, mine);
      for (const over of reads) over.set(path, value);
      try {
        return await edit(env(), () => [{ op: "set", path, value }]);
      } finally {
        if (held.get(path) === mine) held.delete(path);
      }
    },
    async read(get) {
      const over = new Map([...held].map(([path, { value }]) => [path, value]));
      reads.add(over);
      try {
        const layout = await get();
        for (const [path, value] of over) {
          const keys = path.split("/").slice(1), last = keys.pop();
          keys.reduce((o, k) => (o[k] ??= {}), layout)[last] = value;
        }
        return layout;
      } finally {
        reads.delete(over);
      }
    },
  };
}

/**
 * Puts a removed widget back (widget_restore), asking before comments in glyx.yml are dropped
 * as `commit` does. Resolves to its id, or throws the error: ID_TAKEN when another widget has
 * the id now, CONFLICT when glyx.yml changed on disk. Null when the user chose not to save.
 */
export async function restoreWidget(env, args, dropComments = null) {
  try {
    return (await env.invoke("widget_restore", { ...args, dropComments }))?.id ?? args.id;
  } catch (e) {
    if (e?.code !== "COMMENTS_WOULD_BE_LOST") throw e;
    const choice = await ask(COMMENTS, COMMENT_ANSWERS);
    return choice ? restoreWidget(env, args, choice) : null;
  }
}

/** A value of glyx.yml in a line of a question: as JSON, cut short. */
function brief(v) {
  const s = JSON.stringify(v ?? null);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/**
 * The part of glyx.yml that stops it loading (settings/repair.rs config_repair_plan): { rev, path,
 * field, value, widget }, or null when no one part will do (a YAML syntax error, two mistakes far
 * apart): then only opening the file or a backup helps.
 */
export function repairPlan(env) {
  return env.invoke("config_repair_plan").catch(() => null);
}

/** What a repair plan takes out, in words. */
export function repairWhat(plan) {
  return plan.widget ? t("the widget \"{name}\" ({field})", { name: plan.widget.title || plan.widget.plugin, field: plan.field }) : `${plan.field}: ${brief(plan.value)}`;
}

/**
 * Takes the part of glyx.yml that stops it loading out of it, after asking: a save like Settings'
 * (backup first, revision check, the question about comments). `plan` as `repairPlan` gave it, or
 * read here. Resolves to true when written; the reload that follows loads the rest.
 */
export async function repairConfig(env, plan = null) {
  plan ??= await repairPlan(env);
  if (!plan) {
    env.notify(t("Glyx cannot tell which part of glyx.yml to take out. Open the file to fix it, or put back a backup."));
    return false;
  }
  const q = t("Take {what} out of glyx.yml? The rest then loads. The file as it is now is backed up first.", { what: repairWhat(plan) });
  if (!(await ask(q, [[t("Remove"), "danger", true], [t("Cancel"), "", false]]))) return false;
  return commit(env, plan.rev, [{ op: "remove", path: plan.path }], null);
}

/**
 * Puts back the newest backup of glyx.yml that loads (settings_backups `valid`), after asking; the
 * file as it is now is backed up first (settings_restore). Resolves to true when restored.
 */
export async function restoreLastGood(env) {
  const list = await env.invoke("settings_backups").catch(() => []);
  const last = list?.find((b) => b.valid !== false)?.name;
  if (!last) {
    env.notify(list?.length ? t("No backup of glyx.yml loads either. Open the file to fix it.") : t("There is no backup of glyx.yml yet. Open the file to fix it."));
    return false;
  }
  const when = new Date(list.find((b) => b.name === last).modified * 1000).toLocaleString();
  const q = t("Replace glyx.yml with {name} ({when})? The file as it is now is backed up first.", { name: last, when });
  if (!(await ask(q, [[t("Restore"), "primary", true], [t("Cancel"), "", false]]))) return false;
  try {
    await env.invoke("settings_restore", { name: last, mode: "config" });
    return true;
  } catch (e) {
    env.notify(e?.message || String(e));
    return false;
  }
}

/**
 * Where a blocked instance (Diagnostics, settings/mod.rs `issues.blocked`) is in glyx.yml as `s`
 * has it: a widget on a page, the pet, the assistant or a service. Null when it is not there now.
 */
export function blockedPath(s, id) {
  // One placed again (docs/profiles.md §6.3) shows a widget of another page: that one is it.
  const own = ownerOf(s, id);
  if (own) return own.base;
  if (id === "@pet") return s.config?.pet ? "/pet" : null;
  if (id === "@assistant") return s.config?.assistant ? "/assistant" : null;
  if (id.startsWith("@svc:")) {
    const i = (s.config?.services || []).findIndex((x) => x.plugin === id.slice(5));
    return i < 0 ? null : `/services/${i}`;
  }
  for (const [pi, ids] of (s.widgetIds || []).entries()) {
    const wi = ids.indexOf(id);
    if (wi >= 0) return `/pages/${pi}/widgets/${wi}`;
  }
  return null;
}

/**
 * A widget's options with `patch` (host.config.patch) on them: a value replaces the option; a list
 * op (docs/widget-data.md §6.2, as bridge.rs `list_op` checked it) changes the list as glyx.yml has
 * it, else the option's default (`$default`): `{ $append: item }` adds one at the end,
 * `{ $removeAt: i, $expect: item }` takes item i out while it is still that one (its fields, for an
 * object), and throws CONFLICT when it is not.
 */
export function patchConfig(config, patch) {
  const out = { ...config };
  for (const [key, v] of Object.entries(patch || {})) {
    const op = v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).some((k) => k.startsWith("$")) ? v : null;
    if (!op) {
      out[key] = v;
      continue;
    }
    const list = Array.isArray(out[key]) ? out[key].slice() : Array.isArray(op.$default) ? op.$default.slice() : [];
    if ("$append" in op) list.push(op.$append);
    else if ("$removeAt" in op) {
      const i = op.$removeAt;
      const item = list[i];
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const want = op.$expect;
      const byFields = want && typeof want === "object" && !Array.isArray(want);
      const expected = !("$expect" in op) || (byFields ? Object.entries(want).every(([k, x]) => same(item?.[k], x)) : same(item, want));
      const ok = Number.isInteger(i) && i >= 0 && i < list.length && expected;
      if (!ok) throw { code: "CONFLICT", message: "The list changed: that item is not there now" };
      list.splice(i, 1);
    }
    out[key] = list;
  }
  return out;
}
