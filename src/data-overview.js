// Settings › Widget data, its top (docs/data-safety.md §3): where your things are and how they
// are backed up, drawn as a map. glyx.yml and its backups; widget data, its backups and their second
// copy; sync and the copies at the sync place: a box each, with a dot for how it is. What is wrong is
// said over the map, with what mends it; a box opens its folder, its list or its page under the map.

import { h } from "./dom.js";
import { hostText, t } from "./i18n.js";

// The box opened under the map, kept while Settings draws the page again.
let picked = null;
// How many days the dots under Data backups go back.
const DAYS = 14;

// 24×24 line drawings of the boxes, in currentColor.
const DRAW = {
  file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4M12 8v4l3 2"/>',
  data: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  shield: '<path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6z"/><path d="m9 12 2 2 4-4"/>',
  disk: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.6-4M4 13a8 8 0 0 0 14.6 4"/><path d="M5 3v4h4M19 21v-4h-4"/>',
  away: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5"/><rect x="9.5" y="14" width="5" height="5" rx="1"/><path d="M10.5 14v-1.5a1.5 1.5 0 0 1 3 0V14"/>',
  arrow: '<path d="M4 12h15M14 7l5 5-5 5"/>',
};

const draw = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = DRAW[name];
  return svg;
};

/**
 * The group, filled once the host has answered. `got`: what Settings asked the host once for the
 * whole page (storage_info, data_health, settings_backups, data_backups, data_backup_mirror,
 * sync_snapshots), as promises.
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ group: Function, item: Function, loading(): Node, bytes(n: number): string, madeAt(stamp: string): string,
 *   configPath: string, issues(info: object): Node[], folderRow(kind: string, info: object): Node, mirrorRow(m: object): Node,
 *   showBackups(tab: string): void, go(page: string): void }} ui
 */
export function dataOverview(env, ui, got) {
  const box = ui.group(t("Where your things are"), null, ui.loading());
  box.classList.add("dv");
  const card = box.querySelector(".as-card");
  const show = (health) => Promise.all([health, got.info, got.config, got.data, got.mirror, got.away])
    .then(([x, info, configs, items, m, away]) => fill({ x, info, configs, items, m, away: away || [] }))
    .catch((e) => card.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e))));

  function fill(d) {
    const { x, info, configs, items, m, away } = d;
    const b = x.backups, sync = x.sync || { state: "off" };
    // Check now reads every widget's data, so a file that no longer reads is found today and not
    // the day its widget asks for it.
    const check = h("button", { class: "btn small" }, t("Check now"));
    check.onclick = () => {
      check.disabled = true;
      check.textContent = t("Checking…");
      show(env.invoke("data_health", { deep: true }));
    };
    const rows = verdict(d, check);
    const nodes = {
      yml: node("yml", "file", "glyx.yml", `${t("Config folder")} · ${ui.bytes(info.config.size)}`, "ok"),
      cfg: node("cfg", "history", t("Config backups"), configs.length ? t("{n} kept", { n: configs.length }) : t("No backups yet."),
        configs.length ? "ok" : "off"),
      data: node("data", "data", t("Widget data"), `${t("Data folder")} · ${ui.bytes(info.data.size)}`,
        x.unsaved || x.readOnly ? "bad" : aside(x).length ? "warn" : "ok"),
      bk: node("bk", "shield", t("Data backups"), !b.on ? t("Turned off") : b.count ? t("{n} kept", { n: b.count }) : t("None yet."),
        !b.on || b.damaged.length ? "warn" : b.count ? "ok" : "off", days(items)),
      mir: node("mir", "disk", t("Second copy"),
        m.error ? t("Not copied") : m.dir ? (m.at ? t("Last copied {date}.", { date: new Date(m.at).toLocaleDateString() }) : t("Not copied yet.")) : t("Not set up"),
        m.error ? "warn" : m.dir ? "ok" : "off"),
      sync: node("sync", "sync", t("Sync"), syncShort(sync), syncState(sync)),
      away: node("away", "away", t("At the sync place"),
        away.length ? t("{n} sealed copies", { n: away.length }) : t("When sync is on"), away.length ? "ok" : "off"),
    };
    const line = (...boxes) => h("div", { class: "dv-line" }, ...boxes.flatMap((n, i) => (i ? [arrow(), n] : [n])),
      ...Array.from({ length: 3 - boxes.length }, () => [h("div", { class: "dv-gap" }), h("div", { class: "dv-gap" })]).flat());
    const map = h("div", { class: "dv-map", role: "group", "aria-label": t("Where your things are") },
      line(nodes.yml, nodes.cfg), line(nodes.data, nodes.bk, nodes.mir), line(nodes.sync, nodes.away));
    const detail = h("div", { class: "dv-detail" });
    const open = (k) => {
      picked = picked === k ? null : k;
      for (const [key, n] of Object.entries(nodes)) n.setAttribute("aria-pressed", String(key === picked));
      detail.replaceChildren(...(picked ? details(picked, d) : [h("div", { class: "dv-hint" }, t("Click a box for its folder, its list or what changes it."))]));
    };
    for (const [k, n] of Object.entries(nodes)) n.onclick = () => open(k);
    const was = picked;
    picked = null;
    open(was);
    card.replaceChildren(...rows, map, detail);
  }

  /** The rows over the map: what is wrong, each with what mends it; or that all is well. */
  function verdict({ x, info, m }, check) {
    const out = [...ui.issues(info)];
    const say = (level, label, desc, control = "") => {
      const r = ui.item(label, desc, control);
      r.classList.add("as-issue", level);
      out.push(r);
    };
    if (x.unsaved) say("bad", t("Saving"), t("Not saved yet: {what}", { what: x.unsaved }));
    else if (x.readOnly) say("bad", t("Saving"), t("Nothing is being saved: {what}", { what: x.readOnly }));
    const set = aside(x);
    if (set.length) {
      const few = set.length > 4 ? t("{list} and {n} more", { list: set.slice(0, 4).join(", "), n: set.length - 4 }) : set.join(", ");
      const files = set.length === 1 ? t("{n} file was set aside in the data folder, unread or unmerged: {list}.", { n: 1, list: few })
        : t("{n} files were set aside in the data folder, unread or unmerged: {list}.", { n: set.length, list: few });
      say("warn", t("Data files"), `${files} ${t("What they held is not in your data; a data backup from before may have it.")}`,
        h("button", { class: "btn small", onclick: () => env.invoke("config_folder_open", { kind: "data" }) }, t("Open")));
    }
    const b = x.backups;
    if (!b.on) say("warn", t("Data backups"), t("Turned off: your data is only in the data folder."));
    else if (b.damaged.length) say("warn", t("Data backups"), t("{n} cannot be restored (damaged, or built on one that is).", { n: b.damaged.length }));
    const sync = x.sync || { state: "off" };
    if (syncState(sync) === "warn") say("warn", t("Sync"), syncLong(sync), h("button", { class: "btn small", onclick: () => ui.go("sync") }, t("Open Sync")));
    if (m.error) say("warn", t("Second copy"), t("Not copied: {error}", { error: hostText(m.error) }), h("button", { class: "btn small", onclick: () => reveal("mir") }, t("Show")));
    const read = !x.read ? "" : t("Read {items} of {widgets}:", {
      items: x.read.keys === 1 ? t("{n} item", { n: 1 }) : t("{n} items", { n: x.read.keys }),
      widgets: x.read.plugins === 1 ? t("{n} widget", { n: 1 }) : t("{n} widgets", { n: x.read.plugins }),
    });
    if (out.some((r) => r.classList.contains("as-issue"))) {
      out.find((r) => r.classList.contains("as-issue")).querySelector(".as-ctl").prepend(check);
      return out;
    }
    const well = b.count ? t("Every change is on the disk, and the newest data backup was made {when}.", { when: ui.madeAt(b.newest) })
      : t("Every change is on the disk.");
    say("ok", t("All is well"), read ? `${t("{read} all of it reads.", { read })} ${well}` : well, check);
    return out;
  }

  // A row of the map's detail opens on a click: the same as the box's own.
  function reveal(k) {
    box.querySelector(`.dv-node[data-k="${k}"]`)?.click();
  }

  /** What opens under the map for box `k`. */
  function details(k, { x, info, m, away }) {
    const btn = (label, run) => h("button", { class: "btn small", onclick: run }, label);
    const list = (tab) => btn(t("Show the list"), () => ui.showBackups(tab));
    const b = x.backups;
    switch (k) {
      case "yml":
        return [ui.item(ui.configPath.split(/[\\/]/).pop(), h("div", { class: "as-desc" }, h("code", { class: "as-path" }, ui.configPath)),
          h("div", { class: "as-btns" }, btn(t("Open file"), () => env.invoke("config_open")))), ui.folderRow("config", info)];
      case "cfg":
        return [ui.item(t("Config backups"), t("One is made every time Glyx writes glyx.yml. Restoring replaces glyx.yml, and backs up the current file first."), list("config"))];
      case "data":
        return [ui.folderRow("data", info)];
      case "bk": {
        const bad = b.damaged.length ? ` ${t("{n} cannot be restored (damaged, or built on one that is).", { n: b.damaged.length })}` : "";
        const said = !b.on ? t("Turned off: your data is only in the data folder.")
          : b.count ? `${t("{n} kept, the newest made {when}", { n: b.count, when: ui.madeAt(b.newest) })}.${bad}`
            : `${t("None yet: the first is made once you have data of your own.")}${bad}`;
        return [ui.item(t("Data backups"), said, list("data"))];
      }
      case "mir":
        return [ui.mirrorRow(m)];
      case "sync":
        return [ui.item(t("Sync"), syncLong(x.sync || { state: "off" }), btn(t("Open Sync"), () => ui.go("sync")))];
      default:
        return [ui.item(t("At the sync place"),
          `${t("A copy of each computer's newest data backup, sent once a day, sealed: 7 days, 4 weeks and 6 months of each are kept.")} `
            + t("It is there when this computer's disk is not."), away.length ? list("sync") : btn(t("Open Sync"), () => ui.go("sync")))];
    }
  }

  show(got.health);
  return box;
}

/** A box of the map: its drawing, name and dot, and a line under it with `more` (the days' dots) at its end. */
function node(key, drawing, name, sub, state, more = "") {
  const label = { ok: t("fine"), warn: t("needs a look"), bad: t("not working"), off: t("off") }[state];
  return h("button", { type: "button", class: `dv-node ${state}`, "data-k": key, "aria-pressed": "false" },
    h("span", { class: "dv-name" }, draw(drawing), h("span", {}, name), h("span", { class: `dv-dot ${state}`, title: label, "aria-label": label })),
    h("span", { class: "dv-foot" }, h("span", { class: "dv-sub" }, sub), more));
}

const arrow = () => h("div", { class: "dv-arrow", "aria-hidden": "true" }, draw("arrow"));

/** A dot for each of the last DAYS days, filled on a day this computer made a data backup. */
function days(items) {
  const made = new Set((items || []).filter((b) => b.own && b.at).map((b) => new Date(b.at * 1000).toDateString()));
  const today = new Date();
  const dots = [];
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    dots.push(h("i", { class: made.has(d.toDateString()) ? "on" : "", title: d.toLocaleDateString() }));
  }
  const n = dots.filter((d) => d.className === "on").length;
  return h("span", { class: "dv-days", role: "img", "aria-label": t("Backed up on {n} of the last {days} days", { n, days: DAYS }) }, ...dots);
}

/** The files the store set aside because it could not read or merge them. */
const aside = (x) => [...(x.aside?.damaged || []), ...(x.aside?.unmerged || [])];

function syncState(sync) {
  if (["offline", "held", "error", "removed"].includes(sync.state) || sync.differed) return "warn";
  return sync.state === "ok" || sync.state === "syncing" ? "ok" : "off";
}

function syncShort(sync) {
  return { off: t("Off"), ok: t("Up to date"), paused: t("Paused."), syncing: t("Syncing…"), offline: t("Cannot be reached"),
    held: t("A change waits for you") }[sync.state] || t("Needs a look");
}

function syncLong(sync) {
  const said = { off: t("Off: your data is on this computer only (Settings › Sync)."), ok: t("Up to date with your other computers."), paused: t("Paused."),
    syncing: t("Syncing…"), offline: t("The sync server cannot be reached; changes wait here."),
    held: t("A change from another computer waits for you (Settings › Sync).") };
  if (sync.member?.folder) said.offline = t("The sync folder cannot be reached; changes wait here.");
  const differed = sync.differed ? ` ${t("{n} value(s) differed between computers and were fetched again.", { n: sync.differed })}` : "";
  return `${said[sync.state] || hostText(sync.error) || sync.state}${differed}`;
}
