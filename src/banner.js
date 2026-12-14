// The banner under the title bar: a config error (the previous config still runs), the host's
// warnings, and tray values or pills of glyx.yml whose widget is gone, with a way to mend them.
// main.js draws it after every load with the layout it read. The bar that says widget data is
// not on the disk yet (unsaved.js) is the host's to show and hide, at any time, and the strip of
// sync trouble (sync-strip.js) follows the sync's status: both start with the first banner drawn.

import { h, icon } from "./dom.js";
import { toast } from "./dialog.js";
import { edit, repairPlan, repairConfig, restoreLastGood, repairWhat } from "./config.js";
import { watchUnsaved } from "./unsaved.js";
import { watchSync } from "./sync-strip.js";
import { hostText, t } from "./i18n.js";

/** Whether a glyx.yml without an error ran in this session: before one did, an error has no "previous config". */
let ranOnce = false;

/** Whether the bars of unsaved widget data and of sync trouble (sync-strip.js) watch the host yet. */
let watching = false;

/** Draws the banner for `layout` (the host's answer to load). `env`: { invoke, notify, listen, settings(page) }. */
export function renderBanner(layout, env) {
  const banner = document.getElementById("banner");
  if (!watching && env.listen) {
    watching = true;
    watchUnsaved(env.listen);
    if (env.settings) watchSync(env);
  }
  if (!layout.error) ranOnce = true;
  const first = !!layout.error && !ranOnce;
  // A tray value or pill that shows no widget is said in words, with a way out, not as its warning.
  const lost = layout.error ? [] : layout.labelMissing || [];
  const said = new Set(lost.map((m) => m.warning));
  const msg = first ? `${t("glyx.yml has an error, so Glyx started without it. Fix it, or put back the last backup:")}\n${hostText(layout.error)}`
    : layout.error ? `${t("Config error, the previous config is still active:")}\n${hostText(layout.error)}` : layout.warnings.filter((w) => !said.has(w)).map(hostText).join("\n");
  banner.hidden = !msg && !lost.length;
  // ✕ hides it until the next reload, which shows it again if the problem is still there.
  banner.replaceChildren(h("div", { class: "banner-body" }, msg ? h("span", {}, msg) : "", layout.error ? errorRow(env) : "", ...lost.map((m) => lostLabelRow(m, env))),
    h("button", { class: "ibtn", title: t("Hide"), onclick: () => (banner.hidden = true) }, icon("x")));
  banner.classList.toggle("warn", !layout.error);
}

/**
 * glyx.yml does not load (at the first start nothing of it runs yet; later the previous config
 * still does): open it to fix it, take out the part that stops it (when Glyx can tell which,
 * config.js repairConfig), or put back the newest backup that loads (restoreLastGood). Each
 * writes a backup of the broken file first; the reload after it draws the banner again.
 */
function errorRow(env) {
  const busy = (fn) => async (e) => {
    e.target.disabled = true;
    if (!(await fn())) e.target.disabled = false;
  };
  const row = h("div", { class: "banner-row" },
    h("button", { class: "btn small primary", onclick: () => env.invoke("config_open").catch((err) => env.notify(err?.message || String(err))) }, t("Open glyx.yml")),
    h("button", { class: "btn small", onclick: busy(() => restoreLastGood(env)) }, t("Restore last backup")));
  // Offered once the host has found the part, which reads the file.
  repairPlan(env).then((plan) => {
    if (!plan || !row.isConnected) return;
    const fix = h("button", { class: "btn small", title: repairWhat(plan), onclick: busy(() => repairConfig(env, plan)) }, t("Remove the broken part"));
    row.insertBefore(fix, row.children[1]);
  });
  return row;
}

/**
 * A tray value or pill of glyx.yml whose widget is gone (`labelMissing`, state.rs): what it is in
 * plain words, Show <the widget it most likely meant> when the host can tell, and Remove.
 */
function lostLabelRow(m, env) {
  const act = (label, to, primary) => h("button", { class: `btn small${primary ? " primary" : ""}`, onclick: (e) => (e.target.disabled = true, mendLabel(m, to, env)) }, label);
  return h("div", { class: "banner-row" },
    h("span", { title: `glyx.yml: ${m.source}` }, m.slot == null
      ? t("The tray icon shows a widget that is no longer on the dashboard.")
      : t("A floating pill shows a widget that is no longer on the dashboard.")),
    m.suggest ? act(t("Show {name}", { name: m.suggestName }), m.suggest, true) : "",
    act(m.slot == null ? t("Clear") : t("Remove pill"), null, !m.suggest));
}

/**
 * Points that tray value or pill at `to` (keeping its detail), or takes it out (null): a save like
 * Settings' (backup, revision check), then a toast whose Undo writes it back as it was.
 */
async function mendLabel(m, to, env) {
  const path = m.slot == null ? "/label/tray" : `/label/pills/${m.slot}`;
  const sourceOf = (p) => (typeof p === "string" ? p : p?.source);
  let was, now;
  // Both writes are made from the file as it is then, again when another save came between (config.js edit).
  const saved = await edit(env, (s) => {
    const label = s.config.label || {};
    was = m.slot == null ? label.tray : label.pills?.[m.slot];
    if (sourceOf(was) !== m.source) return env.notify(t("glyx.yml changed in the meantime; it was not touched.")), false;
    now = to == null ? null : typeof was === "string" ? to : { ...was, source: to };
    return [now == null ? { op: "remove", path } : { op: "set", path, value: now }];
  });
  if (!saved) return;
  const done = now == null ? (m.slot == null ? t("Tray value cleared.") : t("Pill removed.")) : t("Now showing {name}.", { name: m.suggestName });
  if (!(await toast(done, t("Undo")))) return;
  await edit(env, (back) => {
    const op = now == null && m.slot != null
      ? { op: "insert", path: `/label/pills/${Math.min(m.slot, back.config.label?.pills?.length ?? 0)}`, value: was }
      : { op: "set", path, value: was };
    // A pill list the remove emptied is written again whole.
    if (op.op === "insert" && !back.config.label?.pills) Object.assign(op, { op: "set", path: "/label/pills", value: [was] });
    return [op];
  });
}
