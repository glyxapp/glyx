// Settings › Data & backups › Data backups (docs/data-safety.md §2): the user's own data as it was,
// listed and restored on its own. glyx.yml stays as it is; a config backup's Restore
// (app-settings.js) still offers the data that went with it. With sync on, the snapshots the
// group's computers keep at the sync place (docs/sync.md §4.2) are listed after this computer's,
// and restored the same way.

import { ask } from "./dialog.js";
import { h } from "./dom.js";
import { hostText, t } from "./i18n.js";

/**
 * The group, filled once the host has listed the backups.
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ group: Function, item: Function, loading(): Node, rebuild(): void, bytes(n: number): string, madeAt(stamp: string): string,
 *   describeChanges(changes: object[], widgets?: number): string, heldRows(list?: object[]): number, waits(n: number): string }} ui
 */
export function dataBackups(env, ui) {
  const note = [
    t("Your own data (tasks, notes, rows) as it was."),
    t("One is made each day it changed, with a config backup, and before Glyx deletes or merges any of it."),
    t("Restoring one merges it into your data as it is now: nothing you made since is lost."),
  ].join(" ");
  const box = ui.group(t("Data backups"), note, ui.loading());
  const card = box.querySelector(".as-card");
  // The second copy (mirror.rs): a folder on another disk or a share that follows the backups.
  const mirror = async (dir) => {
    try {
      await env.invoke("data_backup_mirror", { dir });
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    show();
  };
  const mirrorRow = (m) => {
    const choose = h("button", { class: "btn small", onclick: async () => {
      const dir = await env.invoke("storage_pick_folder");
      if (dir) mirror(dir);
    } }, m.dir ? t("Change…") : t("Choose a folder…"));
    const stop = m.dir ? h("button", { class: "btn small", onclick: () => mirror("") }, t("Stop")) : "";
    const last = m.error ? t("Not copied: {error}", { error: hostText(m.error) })
      : m.at ? t("Last copied {date}.", { date: new Date(m.at).toLocaleString() }) : t("Not copied yet.");
    const text = m.dir
      ? `${m.dir}\Glyx backup. ${last}`
      : `${t("None. The backups are beside glyx.yml: on the same disk as your data, unless the config folder is elsewhere.")} `
        + t("A folder on another disk or a share gets every backup too.");
    const row = ui.item(t("Second copy"), text, h("div", { class: "as-btns" }, choose, stop));
    row.querySelector(".as-desc")?.classList.toggle("as-warn", !!m.error);
    return row;
  };
  const show = () => Promise.all([env.invoke("data_backups"), env.invoke("data_backup_mirror", { dir: null }), env.invoke("sync_snapshots").catch(() => [])]).then(([items, m, away]) => {
    const now = h("button", { class: "btn small" }, t("Back up now"));
    now.onclick = async () => {
      now.disabled = true;
      try {
        if (!(await env.invoke("data_backup_now"))) env.notify(t("Nothing of yours changed since the last data backup."));
      } catch (e) {
        env.notify(e?.message || String(e));
      }
      show();
    };
    const own = items.filter((b) => b.own);
    const why = (b) => (b.held ? ` · ${t("kept before a change, until {date}", { date: new Date(b.held).toLocaleDateString() })}` : "");
    const whose = (b) => (b.own ? "" : ` · ${t("another install or computer")}`);
    const bad = (b) => (b.ok === false ? ` · ${t("damaged")}` : "");
    const kept = own.length ? t("{n} kept, the newest made {when}", { n: own.length, when: ui.madeAt(own[0].stamp) }) : t("None yet.");
    const snapshot = (s) => (take, dry) => env.invoke("sync_snapshot_restore", { name: s.name, take, dry });
    card.replaceChildren(
      ui.item(t("This computer's data"), kept, now),
      mirrorRow(m),
      ...items.map((b) => ui.item(when(b), `${ui.bytes(b.size)}${whose(b)}${why(b)}${bad(b)}`,
        h("button", { class: "btn small", onclick: () => restore(env, ui, b) }, t("Restore")))),
      ...((away || []).length ? [ui.item(t("At the sync place"),
        `${t("A copy of each computer's newest data backup, sent once a day, sealed: 7 days, 4 weeks and 6 months of each are kept.")} `
          + t("It is there when this computer's disk is not."), "")] : []),
      ...(away || []).map((s) => ui.item(new Date(s.at).toLocaleString(), `${ui.bytes(s.size)} · ${s.own ? t("this computer") : s.by || t("another computer")}`,
        h("button", { class: "btn small", onclick: () => restore(env, ui, { at: s.at / 1000 }, snapshot(s)) }, t("Restore")))));
  }).catch((e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));
  show();
  return box;
}

const when = (b) => new Date((b.at || 0) * 1000).toLocaleString();

/**
 * Restores a data backup on its own: merged into the data as it is, glyx.yml untouched. Says
 * first what it would bring back; the data from before is kept as a backup of its own.
 */
async function restore(env, ui, b, run = (take, dry) => env.invoke(dry ? "data_restore_preview" : "data_restore", { name: b.name, take })) {
  let plan;
  try {
    plan = await run(false, true);
  } catch (e) {
    env.notify(e?.message || String(e));
    return ui.rebuild();
  }
  const adds = ui.describeChanges(plan.changes || [], plan.widgets);
  const held = ui.heldRows(plan.held);
  const differ = plan.conflicts || 0;
  if (!adds && !held && !differ) return env.notify(t("Everything in the data backup of {when} is already in your data.", { when: when(b) }));
  const brings = adds ? t("It brings back {adds}.", { adds }) : t("It brings back nothing that is missing.");
  const later = held ? ` ${ui.waits(held)}.` : "";
  const differs = differ === 1 ? t("{n} value (a note's text, a setting) differs from then: kept as now, or taken from the backup.", { n: differ })
    : t("{n} values (a note's text, a setting) differ from then: kept as now, or taken from the backup.", { n: differ });
  const values = differ ? ` ${differs}` : "";
  const refused = plan.warnings?.length ? ` ${t("Some of it cannot come back: {list}", { list: plan.warnings.join(" ") })}` : "";
  const actions = [[t("Restore"), "primary", "merge"], ...(differ ? [[t("Restore, and take its values"), "", "take"]] : []), [t("Cancel"), "", null]];
  const mode = await ask(
    `${t("Restore your data of {when}?", { when: when(b) })} ${brings}${later}${values}${refused} `
      + t("Nothing you made since is lost, and your data as it is now is backed up first."),
    actions);
  if (!mode) return;
  try {
    const r = await run(mode === "take", false);
    const failed = r?.warnings || [];
    env.notify(failed.length ? t("Your data of {when} was restored, but not all of it: {list}", { when: when(b), list: failed.join(" ") })
      : t("Your data of {when} was restored.", { when: when(b) }));
    ui.rebuild();
  } catch (e) {
    env.notify(e?.message || String(e));
  }
}

/**
 * Settings › Data & backups › Data health: whether what widgets keep is saved, what the store
 * set aside because it could not read or merge it, and whether the data backups can be
 * restored (health.rs). Check now reads every widget's data, so a file that no longer reads is
 * found today and not the day its widget asks for it.
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ group: Function, item: Function, loading(): Node, madeAt(stamp: string): string }} ui
 */
export function dataHealth(env, ui) {
  const box = ui.group(t("Data health"), t("Whether what widgets keep is saved, can be read, and is backed up."), ui.loading());
  const card = box.querySelector(".as-card");
  const few = (list) => (list.length > 4 ? t("{list} and {n} more", { list: list.slice(0, 4).join(", "), n: list.length - 4 }) : list.join(", "));
  const show = (deep = false) => env.invoke("data_health", { deep }).then((x) => {
    const check = h("button", { class: "btn small" }, t("Check now"));
    check.onclick = () => {
      check.disabled = true;
      check.textContent = t("Checking…");
      show(true);
    };
    const open = () => h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open", { kind: "data" }) }, t("Open"));
    const saving = x.unsaved ? t("Not saved yet: {what}", { what: x.unsaved })
      : x.readOnly ? t("Nothing is being saved: {what}", { what: x.readOnly }) : t("Every change is on the disk.");
    const set = [...x.aside.damaged, ...x.aside.unmerged];
    const count = (n, one, many) => (n === 1 ? one : many);
    const read = x.read ? t("Read {items} of {widgets}:", {
      items: count(x.read.keys, t("{n} item", { n: 1 }), t("{n} items", { n: x.read.keys })),
      widgets: count(x.read.plugins, t("{n} widget", { n: 1 }), t("{n} widgets", { n: x.read.plugins })),
    }) : "";
    const aside = set.length === 1 ? t("{n} file was set aside in the data folder, unread or unmerged: {list}.", { n: 1, list: few(set) })
      : t("{n} files were set aside in the data folder, unread or unmerged: {list}.", { n: set.length, list: few(set) });
    const files = set.length
      ? `${read ? `${read} ` : ""}${aside} ${t("What they held is not in your data; a data backup from before may have it.")}`
      : x.read ? t("{read} all of it reads.", { read }) : t("Nothing was set aside as damaged.");
    const b = x.backups;
    const bad = b.damaged.length ? ` ${t("{n} cannot be restored (damaged, or built on one that is).", { n: b.damaged.length })}` : "";
    const backed = !b.on ? t("Turned off: your data is only in the data folder.")
      : b.count ? `${t("{n} kept, the newest made {when}", { n: b.count, when: ui.madeAt(b.newest) })}.${bad}`
        : `${t("None yet: the first is made once you have data of your own.")}${bad}`;
    const sync = x.sync || { state: "off" };
    const synced = { off: t("Off: your data is on this computer only (Settings › Sync)."), ok: t("Up to date with your other computers."), paused: t("Paused."),
      syncing: t("Syncing…"), offline: t("The sync server cannot be reached; changes wait here."),
      held: t("A change from another computer waits for you (Settings › Sync).") };
    if (sync.member?.folder) synced.offline = t("The sync folder cannot be reached; changes wait here.");
    const differed = sync.differed ? ` ${t("{n} value(s) differed between computers and were fetched again.", { n: sync.differed })}` : "";
    const syncLine = `${synced[sync.state] || hostText(sync.error) || sync.state}${differed}`;
    card.replaceChildren(
      ui.item(t("Saving"), saving, check),
      ui.item(t("Data files"), files, set.length ? open() : ""),
      ui.item(t("Data backups"), backed),
      ui.item(t("Sync"), syncLine));
    const syncWrong = ["offline", "held", "error", "removed"].includes(sync.state) || sync.differed;
    for (const [row, wrong] of [[0, x.unsaved || x.readOnly], [1, set.length], [2, !b.on || b.damaged.length], [3, syncWrong]]) {
      card.children[row]?.querySelector(".as-desc")?.classList.toggle("as-warn", !!wrong);
    }
  }).catch((e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));
  show();
  return box;
}
