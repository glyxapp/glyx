// Settings › Data & backups (docs/settings.md §7.2, docs/data-safety.md): where your things are and
// how they are backed up, drawn as a map (data-overview.js); the backups in one group, a tab each
// (data-backups.js); what widgets keep, a row per widget with one menu for its actions; what can be
// cleaned up; and the sealed files (data-seals.js), folded.

import { readHead, takenIds, restoreWidget } from "./config.js";
import { menuItem, popMenu } from "./context-menu.js";
import { dataBackups, mirrorRow, showTab } from "./data-backups.js";
import { dataOverview } from "./data-overview.js";
import { dataSeals } from "./data-seals.js";
import { ask, modal } from "./dialog.js";
import { h, icon } from "./dom.js";
import { t } from "./i18n.js";
import { text } from "./text.js";

// A table from Settings › Data (docs/data-tables.md §9): its module loads when one is opened.
const openTable = (env, x, e, title) => import("./table-editor.js").then((m) => m.openTable(env, { plugin: x.plugin, key: e.storageKey, title }));
// The Downloaded packs rows' listener of glyx-packs (packRows()).
let packsListener = null;
// How many widgets show in Widget data, the largest first, before the rest fold under one row.
const FIRST = 5;

/**
 * The page's groups.
 * @param {{ s: object, env: object, group: Function, item: Function, build(): void, close(): void, cancel(): void,
 *   unsaved(): boolean, go(page: string): void, shown: Set<string>, focus: { plugin: string | null } }} ctx
 * `shown`: the plugins (and "@trash", "@more", "@packs", "@sealed") opened, kept across build();
 * `focus.plugin`: the plugin whose row the list scrolls to once storage_info has answered.
 */
export function dataPage(ctx) {
  const { s, env, group, item, build, close, cancel } = ctx;
  const shownData = ctx.shown;
  return data();

  function data() {
    const loading = () => h("div", { class: "as-row as-empty" }, t("Loading…"));
    // Asked once for the map and the groups under it.
    const got = {
      info: env.invoke("storage_info"),
      health: env.invoke("data_health", { deep: false }),
      config: env.invoke("settings_backups"),
      data: env.invoke("data_backups"),
      mirror: env.invoke("data_backup_mirror", { dir: null }),
      away: env.invoke("sync_snapshots").catch(() => []),
    };
    // Each is read where it is used; one that fails says so there, not as an unhandled rejection here.
    for (const p of Object.values(got)) p.catch(() => {});
    const widgetData = withActions(group(t("Widget data"), t("What widgets keep on this computer, the largest first."), loading()),
      h("button", { class: "btn small", title: t("Saves what you made in widgets, with glyx.yml, to a file another computer can import."),
        onclick: () => exportData() }, t("Export…")),
      h("button", { class: "btn small", title: t("Merges such a file into what is here; it never deletes anything."), onclick: () => importData() }, t("Import…")));
    const cleanup = group(t("Clean up"), t("Frees space Glyx can do without. Nothing here touches glyx.yml."), loading());
    // Read with the list, as storage_info measures every folder first.
    const backupBox = h("input", { type: "checkbox", class: "f-switch", disabled: true });
    const backupRow = item(t("Back up your data with the config"),
      t("Your tasks, known words and saved stories go into the backups beside glyx.yml, so Restore can bring them back too."), backupBox);
    // This computer's data backups (Clean up), once storage_info has counted them.
    let ownBackups = null;
    env.invoke("data_backup", { on: null }).then((on) => {
      backupBox.checked = on;
      backupBox.disabled = false;
    }).catch(() => {});
    backupBox.onchange = async () => {
      backupBox.disabled = true;
      const want = backupBox.checked;
      backupBox.checked = await env.invoke("data_backup", { on: want }).catch((e) => (env.notify(e?.message || String(e)), !want));
      backupBox.disabled = false;
      // Turning it off stops new ones; the ones made stay in the config folder until deleted.
      const n = ownBackups?.count || 0, v = { n, size: bytes(ownBackups?.size || 0) };
      if (!want && !backupBox.checked && n) {
        const q = n === 1 ? t("Also delete the 1 data backup this computer already made ({size})?", v)
          : t("Also delete the {n} data backups this computer already made ({size})?", v);
        const why = n === 1
          ? t(
            "It stays in the config folder beside glyx.yml, which may be synced to other computers, until you delete it (Clean up). Without it, Restore cannot bring back this computer's data.")
          : t(
            "They stay in the config folder beside glyx.yml, which may be synced to other computers, until you delete them (Clean up). Without them, Restore cannot bring back this computer's data.");
        clean([ownBackups], `${q} ${why}`, t("Delete"), t("Keep"));
      }
    };
    const ui = { group, item, loading, rebuild: () => build(), bytes, madeAt, describeChanges, heldRows, waits };
    const backups = dataBackups(env, { ...ui, restoreConfig: (name) => restore(name), switchRow: backupRow }, got);
    const overview = dataOverview(env, {
      ...ui, configPath: s.path, go: ctx.go,
      issues: (info) => [...readOnlyRows(info), ...oldDataRows(info)],
      folderRow: (kind, info) => (kind === "config"
        ? folderRow("config", t("Config folder"), info.config, info.defaultDir,
          t("glyx.yml and its backups. In a synced folder (OneDrive, Dropbox) several computers share one setup."))
        : folderRow("data", t("Data folder"), info.data, info.defaultDir,
          t("What widgets store, pill positions and this computer's preferences. Best kept on this computer."))),
      mirrorRow: (m) => mirrorRow(env, ui, m),
      showBackups: (tab) => {
        showTab(tab);
        build();
        document.getElementById("as-backups")?.scrollIntoView({ block: "start", behavior: "smooth" });
      },
    }, got);
    got.info.then((info) => {
      ownBackups = info.items.find((x) => x.kind === "data-backups") || null;
      widgetData.querySelector(".as-card").replaceChildren(...dataRows(info));
      const card = cleanup.querySelector(".as-card");
      const rows = [...cacheRows(info), ...cleanRows(info.items)];
      card.replaceChildren(...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("Nothing else to clean up."))]));
      packRows(card);
      const focus = ctx.focus.plugin;
      const row = focus && widgetData.querySelector(`[data-plugin="${CSS.escape(focus)}"]`);
      ctx.focus.plugin = null;
      if (row) {
        row.scrollIntoView({ block: "start" });
        row.classList.add("as-flash");
        row.querySelector("button")?.focus();
      }
    }).catch((e) => {
      for (const g of [widgetData, cleanup]) g.querySelector(".as-card").replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
    });
    return [overview, backups, widgetData, cleanup, fold(dataSeals(env, { group, item }), "@sealed")];
  }

  /** `buttons` on the line of group `g`'s name, at its end. */
  function withActions(g, ...buttons) {
    const head = g.querySelector("h4");
    const line = h("div", { class: "as-ghead" });
    head.before(line);
    line.append(head, h("div", { class: "as-btns" }, ...buttons));
    return g;
  }

  /** A row of one line: its name, then what it is and how big, then its button; `tip` says more on hover. */
  function line(label, meta, control, tip = "") {
    const row = item(label, meta, control);
    row.classList.add("as-line");
    if (tip) row.title = tip;
    return row;
  }

  /** A group folded under its name until it is clicked; open while the page is searched. */
  function fold(g, key) {
    const head = g.querySelector("h4");
    const btn = h("button", { type: "button", class: "as-fold" }, h("span", { class: "as-chev", "aria-hidden": "true" }), head.textContent);
    const set = () => {
      g.classList.toggle("as-shut", !shownData.has(key));
      btn.setAttribute("aria-expanded", String(shownData.has(key)));
    };
    btn.onclick = () => {
      if (shownData.has(key)) shownData.delete(key);
      else shownData.add(key);
      set();
    };
    head.replaceChildren(btn);
    set();
    return g;
  }

  /**
   * One button for one action; for several, a ⋯ button whose menu has them. `list`: [name, run,
   * danger] (empty ones left out); `what`: the row's name, for the menu button's label.
   */
  function acts(list, what) {
    const all = list.filter(Boolean);
    if (all.length < 2) return all[0] ? h("button", { class: "btn small", onclick: all[0][1] }, all[0][0]) : "";
    const more = h("button", { class: "btn small as-dots", "aria-haspopup": "menu", "aria-label": t("Actions for {name}", { name: what }), title: t("More") }, icon("more"));
    more.onclick = () => {
      more.setAttribute("aria-expanded", "true");
      popMenu(all.map(([name, run, danger]) => menuItem(name, run, danger ? { class: "am-item danger" } : {})),
        { anchor: more, align: "right", returnTo: more, onClose: () => more.removeAttribute("aria-expanded") });
    };
    return more;
  }

  /**
   * Downloaded packs (docs/packs.md): data a widget downloads once its options need it, such as
   * the words of a language. A pack a widget uses stays; the others can be removed, or downloaded
   * ahead. One row with their count and size, opened to a row each; follows the downloads as they
   * go (glyx-packs, from the host's glyx:packs).
   */
  function packRows(card) {
    const desc = h("div", { class: "as-desc" }, t("Loading…"));
    const toggle = h("button", { class: "btn small", "aria-expanded": String(shownData.has("@packs")) });
    const head = line(t("Downloaded packs"), desc, toggle);
    let rows = [];
    const set = () => {
      const open = shownData.has("@packs");
      toggle.textContent = open ? t("Hide") : t("Show");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.disabled = !rows.length;
      for (const r of rows) r.hidden = !open;
    };
    toggle.onclick = () => {
      if (shownData.has("@packs")) shownData.delete("@packs");
      else shownData.add("@packs");
      set();
    };
    card.prepend(head);
    const fill = () => env.invoke("packs_list").then((all) => {
      const next = [];
      let size = 0, unused = 0, onDisk = 0;
      for (const [plugin, l] of Object.entries(all || {})) {
        const here = new Map((l.installed || []).map((i) => [i.id, i]));
        const call = (cmd, id) => env.invoke(cmd, { plugin, id }).then(fill, (e) => env.notify(e?.message || String(e)));
        for (const o of l.offered || []) {
          const i = here.get(o.id);
          here.delete(o.id);
          size += i?.bytes || 0;
          if (i) onDisk++;
          if (o.state === "installed" && !o.used) unused++;
          const note = {
            installed: o.used ? t("{size} on this computer · a widget uses it", { size: bytes(i?.bytes || 0) })
              : t("{size} on this computer", { size: bytes(i?.bytes || 0) }),
            update: t("A new version downloads when a widget needs it; the one here is used until then"),
            downloading: t("Downloading {size}…", { size: bytes(o.size) }),
            failed: t("Could not download: {error}", { error: o.error || t("unknown error") }),
            missing: o.used ? t("{size} to download", { size: bytes(o.size) }) : t("{size} to download · no widget needs it", { size: bytes(o.size) }),
          }[o.state] || o.state;
          const btn = o.state === "missing" || o.state === "failed" || o.state === "update"
            ? h("button", { class: "btn small", onclick: () => call("packs_get", o.id) }, o.state === "failed" ? t("Try again") : t("Download"))
            : o.state === "installed" && !o.used
              ? h("button", { class: "btn small", onclick: () => call("packs_remove", o.id) }, t("Remove"))
              // One a widget uses cannot be removed: downloaded again, in case it is damaged.
              : o.state === "installed"
                ? h("button", { class: "btn small", onclick: () => call("packs_get", o.id) }, t("Download again"))
                : "";
          next.push(subItem(text(o.name) || o.id, note, btn));
        }
        // Here but no longer offered by this version of Glyx.
        for (const i of here.values()) {
          size += i.bytes;
          onDisk++;
          unused++;
          next.push(subItem(text(i.name) || i.id, t("{size} · not used by this version of Glyx", { size: bytes(i.bytes) }),
            h("button", { class: "btn small", onclick: () => call("packs_remove", i.id) }, t("Remove"))));
        }
      }
      for (const r of rows) r.remove();
      rows = next;
      head.after(...rows);
      // Counted by what is on this computer; the ones offered and not downloaded are in the list.
      desc.textContent = !onDisk ? t("Data a widget downloads only once you use it, such as the words of a language you learn. None so far.")
        : [onDisk === 1 ? t("1 pack") : t("{n} packs", { n: onDisk }), bytes(size), unused ? t("{n} no widget uses", { n: unused }) : ""].filter(Boolean).join(" · ");
      set();
    }, (e) => (desc.textContent = e?.message || String(e)));
    fill();
    // One listener at a time: Settings builds this group again on every keystroke of its search,
    // and the group before is gone then.
    if (packsListener) removeEventListener("glyx-packs", packsListener);
    packsListener = () => (head.isConnected ? fill() : (removeEventListener("glyx-packs", packsListener), (packsListener = null)));
    addEventListener("glyx-packs", packsListener);
  }

  function folderRow(kind, label, f, defaultDir, about) {
    const files = f.files === 1 ? t("{size} in 1 file", { size: bytes(f.size) }) : t("{size} in {n} files", { size: bytes(f.size), n: f.files });
    const desc = h("div", { class: "as-desc" },
      h("code", { class: "as-path" }, f.dir), h("br"), `${files}${f.isDefault ? ` · ${t("default location")}` : ""}. ${about}`);
    return item(label, desc, h("div", { class: "as-btns" },
      h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open", { kind }) }, t("Open")),
      h("button", { class: "btn small", onclick: () => pickAndMove(kind) }, t("Change…")),
      f.isDefault ? "" : h("button", { class: "btn small", title: defaultDir, onclick: () => move(kind, null, defaultDir) }, t("Use default"))));
  }

  /**
   * The data folder while it takes no writes (docs/widget-data.md §5.4): why, and while the folder
   * chosen is missing, Retry (Glyx restarts once it is back) or the default folder from now on.
   */
  function readOnlyRows(info) {
    const d = info.dataFolder || {};
    if (!d.readOnly) return [];
    const act = async (action) => {
      if ((await env.dataFolder?.(action)) && action === "default") build();
    };
    const buttons = d.missing ? h("div", { class: "as-btns" },
      h("button", { class: "btn small", onclick: () => act("retry") }, t("Retry")),
      h("button", { class: "btn small", title: d.defaultDir || info.defaultDir, onclick: () => act("default") }, t("Use default folder"))) : null;
    return [h("div", { class: "as-row as-issue warn" },
      h("div", { class: "as-text" }, h("div", { class: "as-label" }, d.missing ? t("Data folder not available: read-only") : t("Read-only")),
        h("div", { class: "as-desc" }, d.readOnly)),
      buttons ? h("div", { class: "as-ctl" }, buttons) : "")];
  }

  /**
   * The copy of what an older Glyx kept (`data.bak-<stamp>`, docs/widget-data.md §9.5), made once
   * before this one changed any: Glyx never deletes it. When a later Glyx's data is found, which
   * this one may not read right, the copy can be put back.
   */
  function oldDataRows(info) {
    const rows = [];
    const later = info.newerFormat || [];
    const copies = info.oldData || [];
    if (later.length) {
      const name = (id) => info.items.find((x) => x.plugin === id)?.name || id;
      const names = later.map(name).join(", ");
      rows.push(h("div", { class: "as-row as-issue warn" }, h("div", { class: "as-text" },
        h("div", { class: "as-label" }, t("Data from a later version of Glyx")),
        h("div", { class: "as-desc" }, t("The data of {names} was saved by a later version of Glyx, which this one may not read right.", { names })
          + (copies.length ? ` ${t("You can put back the copy from before the upgrade below.")}` : "")))));
    }
    for (const c of copies) {
      const restoreOld = async () => {
        if (!(await ask(t("Put back the widget data from {name}? It replaces what widgets saved since then, and Glyx restarts.", c),
          [[t("Put back & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
        await env.invoke("data_restore_old", { name: c.name }).catch((e) => env.notify(e?.message || String(e)));
      };
      const files = c.files === 1 ? t("{size} in 1 file", { size: bytes(c.size) }) : t("{size} in {n} files", { size: bytes(c.size), n: c.files });
      const desc = h("div", { class: "as-desc" }, h("code", { class: "as-path" }, c.name), h("br"),
        `${files}. ${t("Widget data as an older Glyx left it, copied once before this version changed any. Glyx never deletes it.")}`);
      rows.push(item(t("Data from before the upgrade"), desc, h("div", { class: "as-btns" },
        later.length ? h("button", { class: "btn small", onclick: restoreOld }, t("Put back…")) : "",
        h("button", { class: "btn small", onclick: () => clean([{ id: `old-data:${c.name}` }],
          t("Delete {name}? Without it, the widget data from before the upgrade cannot come back.", c)) }, t("Delete")))));
    }
    return rows;
  }

  async function pickAndMove(kind) {
    const dir = await env.invoke("storage_pick_folder").catch(() => null);
    if (dir) move(kind, dir, dir);
  }

  /** Moves a folder and restarts Glyx; offers to use what is already there when the folder has Glyx files. */
  async function move(kind, dir, shown) {
    const v = { dir: shown }, unsaved = ctx.unsaved() ? ` ${t("Unsaved changes in Settings are lost.")}` : "";
    const q = kind === "config" ? t("Move the config folder to {dir}? Glyx copies its files there, removes them from the old folder and restarts.", v)
      : t("Move the data folder to {dir}? Glyx copies its files there, removes them from the old folder and restarts.", v);
    if (!(await ask(`${q}${unsaved}`, [[t("Move & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
    // From the copy on, the data folder takes no writes: what widgets save until the restart is not kept.
    if (kind === "data") env.notify(t("Moving the data folder… Glyx restarts when it is done; what widgets save until then is not kept."));
    try {
      await env.invoke("storage_move", { kind, dir, adopt: false });
    } catch (e) {
      if (e?.code !== "OCCUPIED") return env.notify(e?.message || String(e));
      const there = kind === "config"
        ? t("{dir} already has a glyx.yml, maybe from another computer. Use it as it is? Your current config files stay where they are.", v)
        : t("{dir} already has Glyx data, maybe from another computer. Use it as it is? Your current data files stay where they are.", v);
      if (!(await ask(there, [[t("Use it & restart"), "primary", true], [t("Cancel"), "", false]]))) return;
      await env.invoke("storage_move", { kind, dir, adopt: true }).catch((err) => env.notify(err?.message || String(err)));
    }
  }

  /**
   * Writes a .glyx.json file where the user picks: everything of theirs (asking whether places
   * and marks go too), or `only` the rows given ([{ plugin, key }]).
   */
  async function exportData(only = null, what = t("your data")) {
    let state = false;
    if (!only) {
      const marks = h("input", { type: "checkbox" });
      const go = await new Promise((resolve) => {
        modal(t("Export your data"), (body, done) => {
          const pick = (v) => () => {
            resolve(v);
            done();
          };
          body.append(h("p", { class: "m-text" }, t(
            "Saves what you made in widgets, such as tasks, known words and saved stories, with glyx.yml, to a file another computer can import. Caches and saved sign-ins never go in it.")),
          h("label", { class: "f-checks as-mark" }, marks, h("span", {}, t("Include places and marks, such as what was seen or read"))),
          h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: pick(false) }, t("Cancel")),
            h("button", { class: "btn primary", onclick: pick(true) }, t("Export…"))));
        }, () => resolve(false));
      });
      if (!go) return;
      state = marks.checked;
    }
    try {
      const path = await env.invoke("data_export", { state, only });
      if (path) env.notify(t("Exported {what} to {path}", { what, path }));
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }

  /** Picks a file to import; its summary opens over the dashboard, so Settings closes. */
  async function importData() {
    try {
      if (await env.invoke("data_import_pick")) cancel();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }

  /**
   * Merges one row of a state with a pattern into another of the same state, or renames it
   * (docs/widget-data.md §8.7): a To-do list no widget shows any more into one that does.
   */
  async function mergeInto(x, e, mine) {
    const others = mine.filter((o) => o.name === e.name && o.storageKey !== e.storageKey);
    const [pre, suf = ""] = e.pattern.split("*");
    const pick = h("select", { class: "f-input" }, ...others.map((o) => h("option", { value: o.storageKey }, nameOf(o))), h("option", { value: "" }, t("A new name…")));
    const name = h("input", { class: "f-input", placeholder: t("New name"), "aria-label": t("New name"), hidden: others.length > 0 });
    // Said in the dialog, where the name can be fixed (storage_merge_key refuses both too).
    const note = h("p", { class: "d-note warn", role: "alert", hidden: true });
    pick.onchange = () => {
      name.hidden = pick.value !== "";
      note.hidden = true;
    };
    name.oninput = () => (note.hidden = true);
    const into = await new Promise((resolve) => {
      modal(t("Merge {name}", { name: nameOf(e) }), (body, done) => {
        const go = () => {
          const key = pick.value || (name.value.trim() ? `${pre}${name.value.trim()}${suf}` : "");
          if (!key) return name.focus();
          const wrong = key === e.storageKey ? t("That is the name of {name} itself. Pick another row, or a new name.", { name: nameOf(e) })
            : new TextEncoder().encode(key).length > 128 ? t("That name is too long. Pick a shorter one.") : "";
          if (wrong) {
            note.textContent = wrong;
            note.hidden = false;
            return name.focus();
          }
          resolve(key);
          done();
        };
        body.append(h("p", { class: "m-text" }, t("Moves {what} into another {kind} row, or under a new name. A widget shows it when its settings name that row.",
          { what: counted(e) || nameOf(e), kind: text(e.label || e.name) })),
        h("div", { class: "as-merge" }, pick, name, note),
        h("div", { class: "d-actions" }, h("button", { class: "btn", onclick: () => { resolve(null); done(); } }, t("Cancel")),
          h("button", { class: "btn primary", onclick: go }, t("Merge"))));
      }, () => resolve(null));
    });
    if (!into) return;
    try {
      const reload = await env.invoke("storage_merge_key", { plugin: x.plugin, from: e.storageKey, into });
      reload.forEach((id) => env.reloadWidget?.(id));
    } catch (err) {
      env.notify(err?.message || String(err));
    }
    build();
  }

  /**
   * Widget data (docs/widget-data.md §8.7): a row per plugin, the largest first, opened to show
   * its parts (your data, each widget's own, the marks its widgets share, its cache, other keys);
   * past the first few, the rest fold under one row. Then the trash.
   */
  function dataRows(info) {
    const rows = [];
    if (info.failed) {
      rows.push(h("div", { class: "as-row as-issue bad" }, h("div", { class: "as-text" },
        h("div", { class: "as-label" }, t("Cannot save widget data")), h("div", { class: "as-desc" }, info.failed))));
    }
    const plugins = info.items.filter((x) => x.kind === "widget").sort((a, b) => b.size - a.size);
    const largest = plugins[0]?.size || 1;
    const groups = plugins.map((x) => pluginRows(x, x.size / largest));
    if (plugins.slice(FIRST).some((x) => x.plugin === ctx.focus.plugin)) shownData.add("@more");
    for (const g of groups.slice(0, FIRST)) rows.push(...g);
    const rest = groups.slice(FIRST);
    if (rest.length) {
      const size = plugins.slice(FIRST).reduce((n, x) => n + x.size, 0);
      const toggle = h("button", { class: "btn small", "aria-expanded": String(shownData.has("@more")) });
      const set = () => {
        const open = shownData.has("@more");
        toggle.textContent = open ? t("Hide") : t("Show");
        toggle.setAttribute("aria-expanded", String(open));
        for (const [head, ...sub] of rest) {
          head.hidden = !open;
          for (const r of sub) r.hidden = !open || !shownData.has(head.dataset.plugin);
        }
      };
      toggle.onclick = () => {
        if (shownData.has("@more")) shownData.delete("@more");
        else shownData.add("@more");
        set();
      };
      rows.push(line(rest.length === 1 ? t("1 more widget") : t("{n} more widgets", { n: rest.length }), bytes(size), toggle), ...rest.flat());
      set();
    }
    if (!plugins.length) rows.push(h("div", { class: "as-row as-empty" }, t("No widget has stored anything yet.")));
    const trash = info.items.find((x) => x.kind === "trash");
    if (trash) rows.push(...trashRows(trash));
    return rows;
  }

  /** The cache of every widget, in Clean up: it downloads again when needed. */
  function cacheRows(info) {
    const caches = info.items.find((x) => x.kind === "caches");
    if (!caches?.size) return [];
    return [line(t("Cache of every widget"), bytes(caches.size),
      cleanBtn(t("Clear all"), "caches", t("Clear the cache of every widget? Your data stays; widgets show their content again once it has loaded.")),
      t("What widgets keep to show at once while they load. It downloads again when needed."))];
  }

  /** What runs storage_clean on `id` after asking `question`. */
  function cleanRun(id, question, label) {
    return () => clean([{ id }], question, label);
  }

  /** A button that runs storage_clean on `id` after asking `question`. */
  function cleanBtn(label, id, question, disabled = false) {
    return h("button", { class: "btn small", disabled: !!disabled, onclick: cleanRun(id, question, label.replace("…", "").replace(" all", "")) }, label);
  }

  /** "63 words known" from a declaration's count, or "63 items". */
  function counted(e) {
    if (e.n == null) return "";
    return e.count ? text(e.count).replace("{n}", e.n.toLocaleString()) : e.n === 1 ? t("1 item") : t("{n} items", { n: e.n.toLocaleString() });
  }

  /** The part of a key its pattern leaves open: "en" of "known:en" for "known:*". */
  function param(e) {
    const [pre, suf = ""] = (e.pattern || "").split("*");
    if (!e.pattern?.includes("*") || !e.key.startsWith(pre) || !e.key.endsWith(suf)) return "";
    return e.key.slice(pre.length, e.key.length - suf.length);
  }

  function nameOf(e) {
    return [e.label ? text(e.label) : e.name || e.key, param(e)].filter(Boolean).join(" · ");
  }

  /** A plugin's row, with a bar for its size against the largest (`share`), and the rows of its parts under it. */
  function pluginRows(x, share) {
    const mine = x.entries.filter((e) => e.kind === "user" && e.scope === "plugin");
    const marks = x.entries.filter((e) => e.kind === "state" && e.scope === "plugin");
    const other = x.entries.filter((e) => e.kind === "other" && e.scope === "plugin");
    const cacheSize = x.entries.filter((e) => e.kind === "cache").reduce((n, e) => n + e.size, 0);
    // x.app: its own instance (data.rs)
    const own = new Map([...x.widgets, ...(x.app ? [x.app] : [])].map((w) => [w.id, { ...w, entries: [] }]));
    for (const e of x.entries.filter((e) => e.widget)) {
      if (!own.has(e.widget)) own.set(e.widget, { id: e.widget, title: "", page: "", gone: true, entries: [] });
      own.get(e.widget).entries.push(e);
    }
    const widgets = [...own.values()].filter((w) => w.entries.length);
    const sub = [];
    const caption = (c) => sub.push(h("div", { class: "as-row as-sub as-subcap" }, c));
    if (mine.length) caption(t("Your data"));
    for (const e of mine) {
      const note = [counted(e), bytes(e.size), e.used === "no" ? t("no widget shows it now") : ""].filter(Boolean).join(" · ");
      const what = counted(e) || t("{name} of {plugin}", { name: nameOf(e), plugin: x.name });
      // Not a row a widget may still show without having said so yet (§8.7).
      const merge = e.pattern?.includes("*") && e.used !== "unknown";
      const menu = acts([
        [t("Export…"), () => exportData([{ plugin: x.plugin, key: e.storageKey }], what)],
        merge && [t("Merge…"), () => mergeInto(x, e, mine)],
        [t("Delete…"), cleanRun(`entry:${x.plugin}:${e.storageKey}`, t("Delete {what}? This cannot be undone, except by restoring a backup.", { what }), t("Delete")), true],
      ], nameOf(e));
      sub.push(subItem(nameOf(e), note, h("div", { class: "as-btns" },
        e.table ? h("button", { class: "btn small", title: t("Its rows, to change or save as CSV (docs/data-tables.md §9)"), onclick: () => openTable(env, x, e, nameOf(e)) }, t("Open…")) : "",
        menu), e.used === "no"));
    }
    if (widgets.length) caption(t("Per widget"));
    for (const w of widgets) {
      const size = w.entries.reduce((n, e) => n + e.size, 0);
      const parts = [...new Set(w.entries.map((e) => (e.kind === "cache" ? t("cache") : e.label ? text(e.label) : e.name || e.key)))];
      const where = w.gone ? t("{id}, not on the dashboard", w) : [w.id, w.page].filter(Boolean).join(", ");
      const label = `${w.title || x.name} (${where})`, v = { id: w.id, name: w.title || x.name };
      const reset = w.entries.some((e) => e.kind === "other")
        ? t("Reset \"{name}\"? Its place, marks and cache are cleared; data you made in it, and what it stored without saying what it is, stays.", v)
        : t("Reset \"{name}\"? Its place, marks and cache are cleared; data you made in it stays.", v);
      const gone = () => clean([{ id: `reset:${x.plugin}:${w.id}` }, ...w.entries.filter((e) => e.storageKey).map((e) => ({ id: `entry:${x.plugin}:${e.storageKey}` }))],
        t("Delete what widget \"{id}\" stored? No widget on the dashboard has that id.", v));
      sub.push(subItem(label, `${parts.join(", ")} · ${bytes(size)}`, w.gone
        ? h("button", { class: "btn small", onclick: gone }, t("Delete"))
        : cleanBtn(t("Reset"), `reset:${x.plugin}:${w.id}`, reset, !w.entries.some((e) => e.kind === "state" || e.kind === "cache"))));
    }
    if (marks.length) {
      sub.push(subItem(t("Marks and places"), `${[...new Set(marks.map(nameOf))].join(", ")} · ${bytes(marks.reduce((n, e) => n + e.size, 0))}`,
        cleanBtn(t("Reset"), `state:${x.plugin}`, t("Reset what {name} widgets share, such as what was seen or read? Your own data stays.", x))));
    }
    if (cacheSize) {
      sub.push(subItem(t("Cache"), t("{size} · Downloads again when needed.", { size: bytes(cacheSize) }),
        cleanBtn(text({ en: "Clear", vi: "Xoá" }), `cache:${x.plugin}`, t("Clear the cache of {name}? Your data stays.", x))));
    }
    if (other.length) {
      const keys = other.map((e) => e.key);
      const list = keys.length > 3 ? t("{keys} and {n} more", { keys: keys.slice(0, 3).join(", "), n: keys.length - 3 }) : keys.join(", ");
      sub.push(subItem(t("Other data"), `${list} · ${bytes(other.reduce((n, e) => n + e.size, 0))}`,
        h("button", { class: "btn small", onclick: () => clean(other.map((e) => ({ id: `entry:${x.plugin}:${e.storageKey}` })),
          t("Delete the other data of {name}? It may be something the widget needs; it starts fresh then.", x)) }, t("Delete"))));
    }
    // What an import brought at another data version waits for a widget to bring it up to its
    // own (§9.4). One that never can (its widget gone, its migration failing) can be dropped
    // here without the data it would have merged into.
    const held = x.held || [];
    if (held.length) {
      const names = [...new Set(held.map(nameOf))].join(", "), v = { names, name: x.name, size: bytes(held.reduce((n, e) => n + e.size, 0)) };
      sub.push(subItem(t("Imported, waiting"), t("{names} · {size} · Merges the next time a widget shows it.", v),
        h("button", { class: "btn small", onclick: () => clean(held.map((e) => ({ id: `held:${x.plugin}:${e.storageKey}` })),
          t("Drop what was imported for {names} and still waits for a widget? What {name} has now stays.", v), t("Drop")) }, t("Drop…"))));
    }
    const lost = mine.map(counted).filter(Boolean);
    const all = lost.length
      ? t("Delete everything {name} stored, {lost} included? This cannot be undone, except by restoring a backup.", { name: x.name, lost: lost.join(", ") })
      : t("Delete everything {name} stored? This cannot be undone, except by restoring a backup.", x);
    const allLabel = x.used || x.app ? t("Delete all…") : t("Delete");
    // Not installed: what the user made in it can go to a file first (docs/widget-data.md §8.7).
    const yours = x.entries.filter((e) => e.kind === "user" && e.storageKey);
    sub.push(subItem(text({ en: "Everything", vi: "Tất cả" }), x.installed ? t("Clears all {name} stored, your data included.", x) : t("The widget is no longer installed."),
      !x.installed && yours.length
        ? acts([[t("Export, then delete…"), () => exportThenDelete(x, yours, lost)], [allLabel, cleanRun(`all:${x.plugin}`, all, t("Delete")), true]], x.name)
        : cleanBtn(allLabel, `all:${x.plugin}`, all)));
    for (const r of sub) r.hidden = !shownData.has(x.plugin);
    const count = x.used ? (x.widgets.length === 1 ? t("1 widget") : t("{n} widgets", { n: x.widgets.length }))
      : x.installed ? (x.app ? t("No card; opens from Mini apps") : t("Not on your dashboard")) : t("Not installed");
    // Short, on the name's line: how many widgets, and what of yours it keeps (its one list counted, or
    // how many lists). The parts, their names and the cache are under Show.
    const yoursSaid = mine.length === 1 ? counted(mine[0]) : mine.length ? t("{n} lists of yours", { n: mine.length }) : "";
    const summary = [count, yoursSaid].filter(Boolean);
    const toggle = h("button", { class: "btn small", "aria-expanded": String(shownData.has(x.plugin)) }, shownData.has(x.plugin) ? t("Hide") : t("Show"));
    toggle.onclick = () => {
      const open = !shownData.has(x.plugin);
      if (open) shownData.add(x.plugin);
      else shownData.delete(x.plugin);
      for (const r of sub) r.hidden = !open;
      toggle.textContent = open ? t("Hide") : t("Show");
      toggle.setAttribute("aria-expanded", String(open));
    };
    const bar = h("span", { class: "as-size", "aria-hidden": "true" }, h("span", { style: `width:${Math.max(3, Math.round(share * 100))}%` }));
    const head = line(`${x.name}${x.installed ? "" : ` (${x.plugin})`}`, summary.join(" · "),
      h("div", { class: "as-btns as-sized" }, bar, h("span", { class: "as-value" }, bytes(x.size)), toggle));
    head.dataset.plugin = x.plugin;
    return [head, ...sub];
  }

  /**
   * A plugin no longer installed (§5.4, §8.7): its user data goes to a .glyx.json file first, and
   * only once that file is written is everything it stored deleted. Cancelled or failed, nothing is.
   */
  async function exportThenDelete(x, mine, lost) {
    const what = lost.length ? lost.join(", ") : t("your data of {name}", x), v = { what, name: x.name };
    const q = t("Save {what} to a file, then delete everything {name} stored on this computer? The file can be imported again once the widget is installed.", v);
    if (!(await ask(q, [[t("Export…"), "primary", true], [t("Cancel"), "", false]]))) return;
    let path = null;
    try {
      path = await env.invoke("data_export", { state: false, only: mine.map((e) => ({ plugin: x.plugin, key: e.storageKey })) });
    } catch (e) {
      return env.notify(e?.message || String(e));
    }
    // No file picked: nothing is deleted.
    if (!path) return;
    try {
      const reload = await env.invoke("storage_clean", { id: `all:${x.plugin}` });
      reload.forEach((id) => env.reloadWidget?.(id));
      env.notify(t("Exported {what} to {path}, and deleted what {name} stored.", { ...v, path }));
    } catch (e) {
      env.notify(t("Exported {what} to {path}, but it could not be deleted: {error}", { ...v, path, error: e?.message || String(e) }));
    }
    build();
  }

  /** A part of a plugin's data, under its row. `warn`: it may be data no widget uses now. */
  function subItem(label, note, control, warn = false) {
    const row = item(label, note, control);
    row.classList.add("as-sub");
    if (warn) row.querySelector(".as-desc")?.classList.add("as-warn");
    return row;
  }

  function trashRows(tr) {
    const n = tr.widgets.length, v = { n, size: bytes(tr.size) };
    const sub = tr.widgets.map((w) => subItem(`${w.title} (${[w.id, w.page].filter(Boolean).join(", ")})`,
      t("Removed {date} · {size}", { date: new Date(w.at).toLocaleString(), size: bytes(w.size) }),
      h("button", { class: "btn small", onclick: () => putBack(w) }, t("Restore"))));
    for (const r of sub) r.hidden = !shownData.has("@trash");
    const toggle = h("button", { class: "btn small", disabled: !n, "aria-expanded": String(shownData.has("@trash")) }, shownData.has("@trash") ? t("Hide") : t("Show"));
    toggle.onclick = () => {
      const open = !shownData.has("@trash");
      if (open) shownData.add("@trash");
      else shownData.delete("@trash");
      for (const r of sub) r.hidden = !open;
      toggle.textContent = open ? t("Hide") : t("Show");
      toggle.setAttribute("aria-expanded", String(open));
    };
    const desc = !n ? t("Widgets you remove wait here for 7 days with what they stored.")
      : n === 1 ? t("1 widget removed in the last 7 days, with what it stored · {size}", v) : t("{n} widgets removed in the last 7 days, with what they stored · {size}", v);
    const empty = cleanBtn(t("Empty"), "trash", n === 1 ? t("Delete the 1 removed widget and what it stored for good?")
      : t("Delete the {n} removed widgets and what they stored for good?", v), !n);
    return [line(t("Trash"), desc, h("div", { class: "as-btns" }, toggle, empty)), ...sub];
  }

  /** Puts a widget back from the trash, under a new id when its own was given to another. */
  async function putBack(w) {
    try {
      if (!(await restoreWidget(env, { plugin: w.plugin, id: w.id }))) return;
    } catch (e) {
      // CONFLICT is glyx.yml changing on disk, not the id: only ID_TAKEN asks for another id.
      if (e?.code !== "ID_TAKEN") return env.notify(e?.message || String(e));
      const fresh = await readHead(env);
      if (!fresh) return;
      const taken = new Set(takenIds(fresh));
      const short = w.plugin.split(".").pop();
      let n = 1;
      while (taken.has(`${short}-${n}`)) n++;
      const asId = `${short}-${n}`;
      if (!(await ask(t("Another widget is \"{id}\" now. Put this one back as \"{asId}\"?", { id: w.id, asId }), [[t("Restore"), "primary", true], [t("Cancel"), "", false]]))) return;
      try {
        if (!(await restoreWidget(env, { plugin: w.plugin, id: w.id, asId }))) return;
      } catch (err) {
        return env.notify(err?.message || String(err));
      }
    }
    // glyx.yml changed: later saves from here start from it.
    const fresh = await readHead(env);
    if (fresh) s.rev = fresh.rev;
    build();
  }

  /** Clean up's lines: only what has something to clean; what each is, on hover. */
  function cleanRows(items) {
    const rows = [];
    for (const x of items) {
      const run = (label, question) => h("button", { class: "btn small", onclick: () => clean([x], question) }, label);
      const one = x.count === 1, v = { n: x.count, size: bytes(x.size) };
      const files = one ? t("1 file · {size}", v) : t("{n} files · {size}", v);
      if (x.kind === "backups" && x.count) {
        rows.push(line(t("Old config backups"), `${files} · ${t("the newest is kept")}`,
          run(t("Delete"), one ? t("Delete 1 old config backup? The newest one is kept.") : t("Delete {n} old config backups? The newest one is kept.", v))));
      } else if (x.kind === "data-backups" && x.count) {
        const q = `${one ? t("Delete the 1 data backup this computer made?") : t("Delete the {n} data backups this computer made?", v)} `
          + t("Restoring an older config then brings back none of this computer's data. Other computers' stay.");
        rows.push(line(t("Data backups from this computer"), files, run(t("Delete"), q),
          t("In the config folder beside glyx.yml, so Restore can bring your data back too.")));
      } else if (x.kind === "other-data-backups" && x.count) {
        // Another computer's sharing the config folder, or an earlier install's whose data folder
        // is gone: nothing tells which, so they stay until deleted here (docs/widget-data.md §8.8).
        const q = `${one ? t("Delete the 1 data backup other installs or computers made?") : t("Delete the {n} data backups other installs or computers made?", v)} `
          + t("If another computer still shares the config folder, restoring an older config there then brings back glyx.yml only. This computer's stay.");
        rows.push(line(t("Data backups from other installs or computers"), files, run(t("Delete"), q),
          t("Made by an earlier install of Glyx, or another computer sharing the config folder. Restore offers them when this computer has none from then.")));
      } else if (x.kind === "claude-status" && x.count) {
        rows.push(line(t("Old Claude Code status files"), t("{n} from sessions idle for a day · {size}", v),
          run(t("Delete"), t("Delete status files of Claude Code sessions idle for a day? Current quota numbers are kept."))));
      } else if (x.kind === "web-cache" && x.size) {
        rows.push(line(t("Web cache"), bytes(x.size),
          run(text({ en: "Clear", vi: "Xoá" }), t("Clear the web cache? Widgets load a little slower the first time afterwards.")),
          t("Pages, images and scripts widgets downloaded. They download again when needed.")));
      }
    }
    return rows;
  }

  async function clean(targets, question, label = t("Delete"), no = t("Cancel")) {
    if (!(await ask(question, [[label, "primary", true], [no, "", false]]))) return;
    try {
      for (const x of targets) {
        const reload = await env.invoke("storage_clean", { id: x.id });
        reload.forEach((id) => env.reloadWidget?.(id));
      }
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    build();
  }

  /**
   * Restores a config backup. When the data of then went with it and would bring something
   * back, asks whether to merge that too (docs/widget-data.md §8.8): nothing made since is lost.
   */
  async function restore(name) {
    // A damaged data backup is a preview with `dataError`, which leaves the config to restore
    // alone. A preview that fails is about the config backup itself (gone since the list was
    // made, or not a valid config): said, with the list as it is now.
    let plan;
    try {
      plan = await env.invoke("settings_restore_preview", { name });
    } catch (e) {
      env.notify(e?.message || String(e));
      return build();
    }
    const n = plan.untrash || 0;
    const back = !n ? "" : ` ${n === 1 ? t("1 widget you removed since comes back from the trash with what it stored.")
      : t("{n} widgets you removed since come back from the trash with what they stored.", { n })}`;
    const adds = plan.data ? describeChanges(plan.changes || [], plan.widgets) : "";
    // Rows of then at another data version than this computer's now wait for their widget
    // (`held`), as an import's do; ones a newer widget made are left out (`newer`).
    const held = plan.data ? heldRows(plan.held) : 0;
    const newer = plan.data ? heldRows(plan.newer) : 0;
    const later = held ? ` ${waits(held)}.` : "";
    const tooNew = !newer ? "" : ` ${newer === 1 ? t("1 part needs a newer version of the widget and is left out.")
      : t("{n} parts need a newer version of the widget and are left out.", { n: newer })}`;
    const lost = plan.dataError ? ` ${t("Your data from then cannot be restored: its backup is missing or damaged.")}` : "";
    // What the merge would refuse (over a widget's quota, say) is said before, not found missing after.
    const refused = plan.data && plan.warnings?.length ? ` ${t("Some of it cannot come back: {warnings}", { warnings: plan.warnings.join(" ") })}` : "";
    // This computer kept none from then (its data folder was lost or reset, say): the one offered
    // is another install's or computer's (`own` false), and named so.
    const whose = plan.data && plan.own === false
      ? ` ${t("This computer kept no data backup from then.")} ${t(
        "The one offered was made {when} by another install of Glyx: an earlier one on this computer, or another computer sharing the config folder.",
        { when: madeAt(plan.stamp) })}`
      : "";
    let mode = "config";
    if (adds || held) {
      const brings = adds ? (whose ? t("With that data, it brings back {adds}.", { adds }) : t("With your data, it brings back {adds}.", { adds }))
        : whose ? t("That data was backed up with it.") : t("Your data from then was backed up with it.");
      const q = `${whose ? t("Restore the data backed up with it too?") : t("Restore your data from then too?")} `
        + `${t("Restoring {name} replaces glyx.yml, and backs up the current file first.", { name })}${back}${whose} ${brings}${later} `
        + `${t("Nothing you made since is lost.")}${tooNew}${refused}`;
      mode = await ask(q, [[t("Config and data"), "primary", "data"], [t("Config only"), "", "config"], [t("Cancel"), "", null]]);
      if (!mode) return;
    } else if (!(await ask(`${t("Replace glyx.yml with {name}? The current file is backed up first.", { name })}${back}${lost}`,
      [[t("Restore"), "primary", true], [t("Cancel"), "", false]]))) return;
    try {
      const r = await env.invoke("settings_restore", { name, mode });
      const failed = r?.data?.warnings || [];
      const waiting = heldRows(r?.data?.held);
      if (r?.dataError) env.notify(t("glyx.yml was restored, but not your data from then: {error}", { error: r.dataError }));
      else if (failed.length) env.notify(t("glyx.yml was restored, but not all your data from then: {warnings}", { warnings: failed.join(" ") }));
      else if (waiting) env.notify(t("glyx.yml was restored with your data from then. {waits}.", { waits: waits(waiting) }));
      close();
    } catch (e) {
      env.notify(e?.message || String(e));
    }
  }
}

/**
 * What a merge brings, in words (backup.rs Report): "12 words known and 3 tasks", and "what 2
 * widgets kept" for `widgets` widgets given their own data. Empty when it brings nothing.
 */
export function describeChanges(changes, widgets = 0) {
  const parts = changes.filter((c) => c.scope === "plugin").map((c) => {
    const n = ((c.added || 0) + (c.updated || 0)).toLocaleString();
    return c.count ? text(c.count).replace("{n}", n) : `${n} ${text(c.label || c.name).toLowerCase()}`;
  });
  if (widgets) parts.push(widgets === 1 ? t("what 1 widget kept") : t("what {n} widgets kept", { n: widgets }));
  return parts.length < 2 ? parts.join("") : t("{list} and {last}", { list: parts.slice(0, -1).join(", "), last: parts.at(-1) });
}

/** Rows of a Report's `held` or `newer` list ([{ name, rows }]). */
function heldRows(list) {
  return (list || []).reduce((n, x) => n + (x.rows || 1), 0);
}

/** "2 parts merge the next time their widgets open", for `n` held rows. */
function waits(n) {
  return n === 1 ? t("1 part merges the next time its widget opens") : t("{n} parts merge the next time their widgets open", { n });
}

/** "on 01/11/2026, 09:12:00" for a data backup `<stamp>.<computer>` (its stamp in UTC); "earlier" without one. */
function madeAt(name) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(name || "");
  return m ? t("on {date}", { date: new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toLocaleString() }) : t("earlier");
}

function bytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.ceil(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
