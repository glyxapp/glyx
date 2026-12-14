// Settings › Diagnostics (docs/settings.md §7.2): what is wrong with glyx.yml and what cannot run,
// each with what Glyx can do about it: take out the part of the file that stops it loading, put
// back the newest backup that loads, remove a widget that cannot run, write the default in place
// of a value this Glyx does not know. Every fix is a save like Settings' (config.js), with a backup.

import { edit, blockedPage, blockedPath, repairPlan, repairConfig, repairWhat, restoreLastGood, restoreWidget } from "./config.js";
import { ask, toast } from "./dialog.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

const LAB = t("A widget at every size it declares, side by side, in a 1282 or 1920 px window, any text size and theme, with live, slow or failing data. Reloads when you come back from your editor.");

/** What Diagnostics lists, for the badge beside it in the Settings list. */
export function issueCount(s) {
  const i = s.issues || {};
  return (i.error ? 1 : 0) + (i.warnings || []).length + Object.keys(i.blocked || {}).length + (s.adopt || []).length;
}

/**
 * Settings › Diagnostics. `ctx`: { s, env, group, item, go(page), cancel(), build(), nav(), dirty(),
 * reopen() } from app-settings.js; `dirty` is whether Settings has changes not saved.
 */
export function diagnosticsPage(ctx) {
  const { s, env, group, item, go, cancel } = ctx;
  const i = s.issues || {};
  const issue = (kind, title, text, ...actions) => h("div", { class: `as-row as-issue ${kind}` },
    h("div", { class: "as-text" }, title ? h("div", { class: "as-label" }, title) : "", h("div", { class: "as-desc" }, text)),
    actions.some(Boolean) ? h("div", { class: "as-ctl" }, ...actions.filter(Boolean)) : "");
  const btn = (label, fn, kind = "") => h("button", { class: `btn small ${kind}`, onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    if (!(await fn())) b.disabled = false;
  } }, label);
  const rows = [];
  if (i.error) {
    // Glyx's own fixes, each a write with a backup of the file first (config.js).
    const fixes = h("span", { class: "as-ctl-group" });
    repairPlan(env).then((plan) => {
      if (!plan || !fixes.isConnected) return;
      fixes.append(h("button", { class: "btn small", title: repairWhat(plan), onclick: () => repairing(ctx, () => repairConfig(env, plan)) }, t("Remove the broken part")));
    });
    rows.push(issue("bad", t("Config error"), i.error, fixes,
      btn(t("Restore last backup"), () => repairing(ctx, () => restoreLastGood(env))),
      btn(t("Open glyx.yml"), () => env.invoke("config_open").then(() => false, (e) => (env.notify(e?.message || String(e)), false)))));
  }
  for (const [id, b] of Object.entries(i.blocked || {})) {
    rows.push(issue(b.status === "setup" ? "warn" : "bad", b.title, b.message,
      h("button", { class: "btn small", onclick: () => (blockedPage(id) ? go(blockedPage(id)) : (cancel(), env.openWidget(id))) }, t("Open settings")),
      blockedPath(s, id) ? btn(t("Remove"), () => removeBlocked(ctx, id, b.title), "danger") : ""));
  }
  // A value this Glyx does not know runs with the default; Use default writes that into the file.
  const fixOf = new Map((i.error ? [] : i.fixes || []).map((f) => [f.warning, f.path]));
  for (const w of i.warnings || []) {
    const path = fixOf.get(w);
    rows.push(issue("warn", null, w, path ? btn(t("Use default"), () => useDefault(ctx, w, path)) : ""));
  }
  // A widget source that had another id takes over its data only once you allow it (docs/widget-data.md §4.7).
  for (const a of s.adopt || []) {
    rows.push(issue("warn", t("{name} wants the data of {from}", a), t("{name} says it used to be {from}, which is not installed. Allow it to copy what {from} kept on this computer?", a),
      h("button", { class: "btn small", onclick: () => adopt(ctx, a) }, t("Allow"))));
  }
  const lab = h("button", { class: "btn small", onclick: () => {
    cancel();
    dispatchEvent(new CustomEvent("glyx:lab"));
  } }, t("Open"));
  return [
    group(null, null, ...(rows.length ? rows : [issue("ok", t("No problems found"), t("glyx.yml loads cleanly and every widget can run."))])),
    group(t("For widget makers"), null,
      item(t("Widget lab"), LAB, lab)),
  ];
}

/**
 * A repair from Diagnostics (`fn` writes glyx.yml): Settings read the file before it, so it opens
 * again on Diagnostics with the file as it is then. Not over changes not saved yet.
 */
async function repairing(ctx, fn) {
  const { env } = ctx;
  if (ctx.dirty()) {
    env.notify(t("Save or cancel your changes in Settings first."));
    return false;
  }
  if (!(await fn())) return false;
  ctx.reopen();
  return true;
}

/** Takes a widget, the pet, the assistant or a service that cannot run out of glyx.yml, with Undo for a widget. */
function removeBlocked(ctx, id, title) {
  const { s, env } = ctx;
  let removed = null;
  return repairing(ctx, async () => {
    const done = await edit(env, async (fresh) => {
      const path = blockedPath(fresh, id);
      if (!path) return null;
      if (!(await ask(t("Remove \"{name}\" from glyx.yml?", { name: title }), [[t("Remove"), "danger", true], [t("Keep"), "", false]]))) return false;
      const m = /^\/pages\/(\d+)\/widgets\/(\d+)$/.exec(path);
      const widget = m && fresh.config.pages[m[1]].widgets[m[2]];
      removed = widget ? { plugin: widget.plugin, id, config: widget, at: { page: Number(m[1]), index: Number(m[2]) } } : null;
      return [{ op: "remove", path }];
    }, { from: s });
    // What it stored waits in the trash for 7 days; Undo puts it back where it was, with it.
    if (done && removed) undo(env, t("Removed \"{name}\".", { name: title }), removed);
    return done;
  });
}

/**
 * Takes a value this Glyx does not know out of glyx.yml, so the default it runs with is what the
 * file says (a moment it cannot place goes). A later Glyx may have written it: asked first.
 */
function useDefault(ctx, warning, path) {
  const { s, env } = ctx;
  return repairing(ctx, async () => {
    const q = t("Write the default in place of this value? A newer Glyx may have written it: on a computer with that version that shares this glyx.yml, it is lost too.");
    if (!(await ask(`${q}\n\n${warning}`, [[t("Use default"), "primary", true], [t("Cancel"), "", false]]))) return false;
    // Read again after another save: the value must still be where the warning said.
    const at = (o) => path.split("/").slice(1).reduce((v, k) => (v == null ? undefined : v[k.replace(/~1/g, "/").replace(/~0/g, "~")]), o);
    return edit(env, (fresh) => (at(fresh.config) === undefined ? null : [{ op: "remove", path }]), { from: s });
  });
}

/** Lets a widget source copy the data of the id it had before; it starts over with it. */
async function adopt(ctx, a) {
  const { s, env } = ctx;
  try {
    const r = await env.invoke("data_adopt", { plugin: a.plugin, from: a.from });
    r.reload.forEach((id) => env.reloadWidget?.(id));
    // What differs from what it already keeps stays in the old file, never lost (§4.7).
    const left = r.left || [], v = { name: a.name, from: a.from, n: r.copied };
    const took = !r.copied ? t("{name} had nothing new to take from {from}.", v) : r.copied === 1 ? t("{name} took 1 part of {from}'s data.", v) : t("{name} took {n} parts of {from}'s data.", v);
    env.notify(left.length ? t("{took} It keeps its own {left}; {from}'s file stays with what differs (data/{from}.json).", { ...v, took, left: left.join(", ") }) : took);
    s.adopt = (s.adopt || []).filter((x) => x !== a);
    const badge = ctx.nav().querySelector('[data-for="diagnostics"] .as-badge');
    if (badge && issueCount(s)) badge.textContent = String(issueCount(s));
    else badge?.remove();
    ctx.build();
  } catch (e) {
    env.notify(e?.message || String(e));
  }
}

/** A widget removed from Diagnostics: the drawer's toast, whose Undo puts it back with what it stored. */
async function undo(env, text, args) {
  if (!(await toast(text, t("Undo")))) return;
  try {
    await restoreWidget(env, args);
  } catch (e) {
    env.notify(e?.code === "ID_TAKEN" || e?.code === "CONFLICT" ? t("{error}. Put it back from Settings › Data & backups.", { error: e.message }) : e?.message || String(e));
  }
}
