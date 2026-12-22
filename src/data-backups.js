// Settings › Backup (docs/data-safety.md §2): how the backups stand, the places they are kept, and
// Restore: a tab for each kind, as a table a page at a time (pager.js). Data: the user's own data
// as it was, restored on its own and merged into what is there; glyx.yml stays as it is. Config: the copies of glyx.yml, a
// Restore that replaces it and offers the data that went with it (data-settings.js). Off this
// computer (docs/sync.md §4.2): the group's computers' sealed copies, restored as a data backup.

import { ask } from "./dialog.js";
import { h } from "./dom.js";
import { hostText, t } from "./i18n.js";
import { firstPage, paged } from "./pager.js";
import { headed, stateTag, statePanel, withIcon } from "./settings-parts.js";

// The tab shown: kept while Settings draws the page again (each tab's page is pager.js's).
let tab = "data";

/** Opens the group at `name` (data, config or sync), at its newest page, the next time it is drawn. */
export function showTab(name) {
  tab = name;
  firstPage(`backups:${name}`);
}

/** The day and time of a data backup named `<stamp>.<computer>` or by its stamp, which is in UTC; null for none. */
function stampDate(name) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name || "");
  return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

/**
 * How the data backups stand: the newest one, whether they are made on their own (`auto`, its
 * switch), and Back up now. Filled once the host has answered.
 */
export function backupState(env, ui, got, auto) {
  const now = h("button", { class: "btn small primary", disabled: true }, t("Back up now"));
  now.onclick = async () => {
    now.disabled = true;
    try {
      if (!(await env.invoke("data_backup_now"))) env.notify(t("Nothing of yours changed since the last data backup."));
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    ui.rebuild();
  };
  const box = h("div", { class: "sp-stands" }, statePanel("off", t("Loading…"), ""));
  got.health.then((x) => {
    const b = x.backups, at = stampDate(b.newest);
    const bad = b.damaged.length ? t("{n} cannot be restored (damaged, or built on one that is).", { n: b.damaged.length }) : "";
    const title = !b.on ? t("Automatic backups are off") : at ? t("Newest backup: {date}", { date: short(at.getTime()) }) : t("No backups yet.");
    const desc = !b.on ? t("Your data is only in the data folder.") : at ? t("One is made every day your data changes.") : t("The first is made once you have data of your own.");
    // With them off, the host makes none by hand either.
    now.disabled = !b.on;
    box.replaceChildren(statePanel(!b.on || bad ? "warn" : at ? "ok" : "off", title, [desc, bad].filter(Boolean).join(" "),
      h("label", { class: "sp-switch" }, auto, h("span", {}, t("Automatic"))), now));
  }).catch((e) => box.replaceChildren(statePanel("bad", e?.message || String(e), "")));
  return box;
}

/** The places the backups are kept: beside glyx.yml, on another disk, off this computer. */
export function backupPlaces(env, ui, got) {
  const box = ui.group(t("Where they are kept"), t("Data backups of the last 7 days, 4 weeks and 6 months are kept."), ui.loading());
  const card = box.querySelector(".as-card");
  Promise.all([got.health, got.mirror]).then(([x, m]) => {
    const on = (yes) => stateTag(yes, yes ? t("On") : t("Off"));
    const sync = x.sync?.member;
    const here = ui.item(t("This computer"), t("Beside glyx.yml. It helps after a wrong delete, not after a broken disk."), h("div", { class: "as-btns" }, on(x.backups.on),
      h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open", { kind: "config" }) }, t("Open folder"))));
    const second = mirrorRow(env, ui, m, t("Another disk"));
    second.querySelector(".as-btns").prepend(on(!!m.dir && !m.error));
    const place = sync?.folder ? t("your sync folder") : sync?.server?.replace(/^https?:\/\//, "") || "";
    const away = ui.item(t("Off this computer"), sync ? t("A sealed copy goes to {place} once a day.", { place }) : t("A sealed copy a day, at the place you sync through. Needs sync on."),
      h("div", { class: "as-btns" }, on(!!sync && x.backups.on), h("button", { class: "btn small", onclick: () => ui.go("sync") }, t("Open Sync"))));
    card.replaceChildren(withIcon(here, "pc"), withIcon(second, "disk"), withIcon(away, "cloud"));
  }).catch((e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));
  return box;
}

/**
 * The second copy (mirror.rs): a folder on another disk or a share that follows the backups.
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ item: Function, rebuild(): void }} ui
 */
export function mirrorRow(env, ui, m, name = t("Second copy")) {
  const mirror = async (dir) => {
    try {
      await env.invoke("data_backup_mirror", { dir });
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    ui.rebuild();
  };
  const choose = h("button", { class: "btn small", onclick: async () => {
    const dir = await env.invoke("storage_pick_folder");
    if (dir) mirror(dir);
  } }, m.dir ? t("Change…") : t("Choose a folder…"));
  const stop = m.dir ? h("button", { class: "btn small", onclick: () => mirror("") }, t("Stop")) : "";
  const last = m.error ? t("Not copied: {error}", { error: hostText(m.error) })
    : m.at ? t("Last copied {date}.", { date: new Date(m.at).toLocaleString() }) : t("Not copied yet.");
  const text = m.dir
    ? `${m.dir}\\Glyx backup. ${last}`
    : `${t("None. The backups are beside glyx.yml: on the same disk as your data, unless the config folder is elsewhere.")} `
      + t("A folder on another disk or a share gets every backup too.");
  const row = ui.item(name, text, h("div", { class: "as-btns" }, choose, stop));
  row.querySelector(".as-desc")?.classList.toggle("as-warn", !!m.error);
  return row;
}

/**
 * The group, filled once the host has listed the backups (`got`: data_backups, settings_backups
 * and sync_snapshots, asked once for the page). The second copy is the map's (data-overview.js).
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ group: Function, item: Function, loading(): Node, rebuild(): void, bytes(n: number): string, madeAt(stamp: string): string,
 *   describeChanges(changes: object[], widgets?: number): string, heldRows(list?: object[]): number, waits(n: number): string,
 *   restoreConfig(name: string): void }} ui
 */
export function dataBackups(env, ui, got) {
  const box = ui.group(t("Restore"), " ", ui.loading());
  box.id = "as-backups";
  const hint = box.querySelector(".as-hint");
  const card = box.querySelector(".as-card");
  const tabs = h("div", { class: "f-seg as-tabs", role: "radiogroup", "aria-label": t("Restore") });
  headed(box, tabs);
  // One line each: what the tab holds and what a Restore does. The longer story is the map's.
  const notes = {
    data: t("Your tasks, notes and rows as they were. Restoring one merges it in: nothing made since is lost."),
    config: t("A copy at every save of glyx.yml. Restoring one replaces it; the file as it is now is backed up first."),
    sync: t("Each computer's newest data backup, sealed, sent once a day: there when this computer's disk is not."),
  };
  // A backup is a row of the table: when, how big, what is special about it, Restore.
  const row = (at, size, note, run) => h("tr", {},
    h("td", {}, at), h("td", { class: "num" }, size), h("td", { class: "as-note" }, note),
    h("td", { class: "act" }, h("button", { class: "btn small", onclick: run }, t("Restore…"))));
  Promise.all([got.data, got.config, got.away]).then(([items, configs, away]) => {
    away ||= [];
    if (tab === "sync" && !away.length) tab = "data";
    const lists = {
      data: () => {
        const notes = (b) => [b.own ? "" : t("another install or computer"),
          b.held ? t("kept before a change, until {date}", { date: new Date(b.held).toLocaleDateString() }) : "",
          b.ok === false ? t("damaged") : ""].filter(Boolean).join(" · ");
        return items.map((b) => row(short(b.at * 1000), ui.bytes(b.size), notes(b), () => restore(env, ui, b)));
      },
      config: () => configs.map((b) => row(short(b.modified * 1000), ui.bytes(b.size), "", () => ui.restoreConfig(b.name))),
      sync: () => {
        const snapshot = (s) => (take, dry) => env.invoke("sync_snapshot_restore", { name: s.name, take, dry });
        return away.map((s) => row(short(s.at), ui.bytes(s.size), s.own ? t("this computer") : s.by || t("another computer"),
          () => restore(env, ui, { at: s.at / 1000 }, snapshot(s))));
      },
    };
    const counts = { data: items.length, config: configs.length, sync: away.length };
    const names = { data: t("Data"), config: t("Config"), sync: t("Off this computer") };
    const draw = () => {
      tabs.replaceChildren(...Object.keys(names).filter((k) => k !== "sync" || away.length).map((k) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(k === tab) }, `${names[k]} · ${counts[k]}`);
        b.onclick = () => {
          tab = k;
          draw();
        };
        return b;
      }));
      hint.textContent = notes[tab];
      const rows = lists[tab]();
      if (!rows.length) return card.replaceChildren(h("div", { class: "as-row as-empty" }, t("No backups yet.")));
      const table = (nodes) => h("table", { class: "as-table", "aria-label": names[tab] },
        h("thead", {}, h("tr", {}, h("th", {}, t("Made")), h("th", { class: "num" }, t("Size")), h("th", {}, ""), h("th", { class: "act" }, ""))),
        h("tbody", {}, ...nodes));
      card.replaceChildren(paged(`backups:${tab}`, rows, { frame: table, name: names[tab] }));
    };
    draw();
  }).catch((e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));
  return box;
}

const when = (b) => new Date((b.at || 0) * 1000).toLocaleString();
// A table's date: the day and the time, without seconds.
const short = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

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
