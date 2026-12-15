// Settings › Permissions (docs/lan-drop.md §6.3 to §6.5), one page of Settings' list with a tab
// each (permissionsPage): Overview (accessPage), first: every plugin and kind in one table; Local
// network (lan-settings.js, with net.lan's part from here); and one per kind of permission the
// user may take back (permPage: Keyboard, What is playing, Clipboard, Commands). What the user can take back after installing it (perm.rs REVOCABLE: lan scope by scope,
// net.lan, clipboard, media, keys, and each command of another plugin), each a switch that
// applies at once (access_cmd.rs); what goes with the plugin itself, in words, as the install
// dialog said it; and what it did, from the access log. The shell's, which no plugin draws.
// `ctx`: { s, env, group, item, pick: { id } }, `pick` the plugin shown, kept across build().

import { h } from "./dom.js";
import { text } from "./text.js";
import { t } from "./i18n.js";
import { ACTIONS, lanPage } from "./lan-settings.js";
import { commandName } from "./plugins-settings.js";

// The ones that can be turned off, scope by scope: [label, what it lets it do].
const SWITCHES = {
  "lan:peers": () => [t("See nearby devices"), t("The names of the devices on your local network; never their addresses.")],
  "lan:messages": () => [t("Message itself on paired devices"), t("Data to the same plugin on a device you paired.")],
  "lan:files": () => [t("Send files you pick, see files received"), t("You pick every file in Windows' own window, and accept every file that comes in.")],
  "net.lan:*": () => [t("Reach devices on your local network"), t("Addresses such as 192.168.x.x: a router, a NAS, a printer. Off, only sites on the internet.")],
  "clipboard:*": () => [t("Put text on the clipboard"), t("Copying from its own menu still works: that is your click, not the plugin.")],
  "media:*": () => [t("See what is playing in any app, and play, pause or skip it"), t("The title, artist and cover Windows shows in its media controls.")],
  "keys:*": () => [t("Count the keys you press"), t("How many keys and words, in any app; never which keys. Off, Glyx stops listening to the keyboard if no other widget counts.")],
};

const MORE_ACTIONS = {
  fetch: () => t("reached a device on the network"),
  write: () => t("put text on the clipboard"),
  read: () => t("read"),
  control: () => t("controlled what is playing"),
  run: () => t("asked to run a command"),
  devices: () => t("allowed devices changed"),
};

const PERM_NAMES = {
  lan: () => t("Send and receive on LAN"),
  "net.lan": () => t("Devices on the network"),
  clipboard: () => t("Clipboard"),
  media: () => t("What is playing"),
  keys: () => t("Keys"),
  commands: () => t("Commands"),
  access: () => t("Permissions"),
};

const WHOLE = "*";
const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

/** A switch for `scope` of `perm` of plugin `id`: asks the host at once, then `redraw()`. */
function switchRow(ctx, redraw, id, perm, scope, granted, label = null) {
  const { s, env, item } = ctx;
  const [own, note] = perm === "commands"
    ? [commandName(s.plugins, scope), t("Runs that command with text it gives; Glyx asks you first when you did not click.")]
    : (SWITCHES[`${perm}:${scope}`] || (() => [`${perm} ${scope}`, ""]))();
  const box = h("input", { type: "checkbox", class: "f-switch", "aria-label": label || own });
  box.checked = granted.includes(scope);
  box.onchange = async () => {
    try {
      await env.invoke("access_set_scope", { plugin: id, perm, scope, on: box.checked });
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    redraw();
  };
  return item(label || own, label ? own : note, box, { now: true });
}

/**
 * lan's Allowed devices for plugin `id` (docs/lan-drop.md §6.3): every device, or only those
 * ticked; one it may not reach is not in its list of devices, and what comes from it is not
 * given to it. `devices`: "paired" or the host's ids; `known`: lan_settings' devices, or null.
 */
function allowedDevices(ctx, redraw, id, devices, known) {
  const { env, item } = ctx;
  const only = Array.isArray(devices);
  const chosen = only ? devices : [];
  const save = async (value) => {
    try {
      await env.invoke("access_set_devices", { plugin: id, devices: value });
    } catch (e) {
      env.notify(e?.message || String(e));
    }
    redraw();
  };
  const paired = known?.paired || [];
  const pick = h("select", { class: "f-input", "aria-label": t("Allowed devices") },
    h("option", { value: "paired" }, t("Every device")), h("option", { value: "only" }, t("Only the devices ticked")));
  pick.value = only ? "only" : "paired";
  // Turning to a list starts with the paired devices ticked, so nothing stops at once.
  pick.onchange = () => save(pick.value === "only" ? paired.map((d) => d.id) : "paired");
  const rows = [item(t("Allowed devices"), t("The devices it may see, message and send files to. One it may not is not in its list, and what comes from it is not given to it."), pick, { now: true })];
  if (!only) return rows;
  // Paired first, then found now, then any ticked that are not around: by name, once each.
  const seen = new Map();
  for (const d of paired) seen.set(d.id, [d.name, t("Paired")]);
  for (const d of known?.found || []) if (!seen.has(d.id)) seen.set(d.id, [d.name, t("On the network now")]);
  for (const fp of chosen) if (!seen.has(fp)) seen.set(fp, [fp.slice(0, 8), t("Not around now")]);
  if (!seen.size) rows.push(h("div", { class: "as-row as-empty" }, t("No device yet. Pair one in Local network, or open a page that finds devices.")));
  for (const [fp, [name, where]] of seen) {
    const box = h("input", { type: "checkbox", class: "f-switch", "aria-label": name });
    box.checked = chosen.includes(fp);
    box.onchange = () => save(box.checked ? [...chosen, fp] : chosen.filter((x) => x !== fp));
    rows.push(h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, name), h("div", { class: "as-desc" }, where)), h("div", { class: "as-ctl" }, box)));
  }
  return rows;
}

/** One line of the access log; `who`: the plugin's id first, on a page of every plugin. */
function logRow(e, who) {
  const what = (MORE_ACTIONS[e.action] || ACTIONS[e.action] || (() => e.action))();
  const perm = who ? "" : (PERM_NAMES[e.perm] || (() => e.perm))();
  const bits = [perm, e.target, e.detail].filter(Boolean).join(" · ");
  const count = e.count > 1 ? t("{n} times, from {from}", { n: e.count, from: when(e.first) }) : "";
  return h("div", { class: `as-row lan-log${e.ok ? "" : " refused"}` },
    h("div", { class: "as-text" },
      h("div", { class: "as-label" }, who ? h("span", { class: "mono" }, e.plugin) : "", who ? " " : "", what, e.ok ? "" : h("span", { class: "as-now" }, t("Refused"))),
      h("div", { class: "as-desc" }, [bits, e.ok ? "" : e.reason, count].filter(Boolean).join(" — "))),
    h("div", { class: "as-ctl as-value" }, when(e.last)));
}

// Settings › Permissions › one kind: [what it is, what it lets a plugin do], for permPage.
export const KINDS = {
  keys: () => [t("Keyboard"), t("Plugins that count the keys you press and words you type, in any app; never which keys. Glyx listens to the keyboard only while one of them is on the dashboard.")],
  media: () => [t("What is playing"), t("Plugins that see what plays in any app (the title, artist and cover Windows shows) and play, pause or skip it.")],
  clipboard: () => [t("Clipboard"), t("Plugins that put text on the clipboard by themselves. Copy in a card's menu needs nothing: that is your click.")],
  commands: () => [t("Commands"), t("Plugins that run another plugin's command with text they give. Glyx asks you first when it was not your click or key.")],
  "net.lan": () => [t("Devices on the network"), t("Plugins that reach addresses on your local network, such as a router, a NAS or a printer. Off, a plugin reaches only sites on the internet.")],
};

/**
 * Settings › Permissions › one kind (`perm`, of KINDS): every plugin that asks for it, a switch
 * for each, and what they did with it. `ctx`: { s, env, group, item, open(plugin) }, `open`
 * going to that plugin's page. `withIntro`: false where the kind is a part of another page
 * (net.lan, under Local network).
 */
export function permPage(ctx, perm, withIntro = true) {
  const { s, env, group, open } = ctx;
  const [title, note] = KINDS[perm]();
  const body = h("div", { class: "access-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));
  async function draw() {
    let all, log;
    try {
      [all, log] = await Promise.all([env.invoke("access_plugins"), env.invoke("access_log", { plugin: null, perm, limit: 100 })]);
    } catch (e) {
      body.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
      return;
    }
    const asking = all.filter((p) => p.perms[perm]);
    const rows = asking.flatMap((p) => {
      const g = p.perms[perm];
      const name = text(s.plugins?.[p.id]?.name) || p.name || p.id;
      const more = open ? h("button", { class: "btn small", onclick: () => open(p.id) }, t("All its permissions…")) : "";
      // A whole permission is one switch by the plugin's name; commands, a heading and one each.
      if (g.asks.length === 1 && g.asks[0] === "*") return [switchRow(ctx, draw, p.id, perm, "*", g.granted, name)];
      const head = h("div", { class: "as-text" }, h("div", { class: "as-label" }, name), h("div", { class: "as-desc mono" }, p.id));
      return [h("div", { class: "as-row as-sub" }, head, h("div", { class: "as-ctl" }, more)),
        ...g.asks.map((scope) => switchRow(ctx, draw, p.id, perm, scope, g.granted))];
    });
    body.replaceChildren(
      group(withIntro ? t("Plugins") : title, note,
        ...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("No plugin asks for this."))])),
      group(withIntro ? t("Activity") : t("Activity of {what}", { what: title }), t("The last 30 days, kept on this computer: what was done and what was refused. Never what was read or sent."),
        ...(log.length ? log.map((e) => logRow(e, true)) : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))])));
  }
  draw();
  return [body];
}

/** The tabs of Settings › Permissions: [id, name]. Their ids were pages of their own once, and
 *  still open their tab (app-settings.js `go`). */
export const PERMISSION_TABS = [
  ["overview", () => t("Overview")],
  ["lan", () => t("Local network")],
  ...["keys", "media", "clipboard", "commands"].map((k) => [k, () => KINDS[k]()[0]]),
];

/**
 * Settings › Permissions, one page: a tab each for the overview, Local network and each kind
 * the user may take back. `ctx`: { s, env, group, item, pick: { id }, tab: { id }, go(id) },
 * `tab` the one open, kept across build() as `pick` is.
 */
export function permissionsPage(ctx) {
  const at = PERMISSION_TABS.some(([k]) => k === ctx.tab.id) ? ctx.tab.id : "overview";
  const to = (k) => ((ctx.tab.id = k), ctx.go("access"));
  // A plugin's own permissions are under the overview's table.
  const c = { ...ctx, open: (plugin) => ((ctx.pick.id = plugin), to("overview")), to };
  const tabs = h("div", { class: "f-seg as-tabs", role: "radiogroup", "aria-label": t("Permissions") },
    ...PERMISSION_TABS.map(([k, name]) => h("button", { type: "button", role: "radio", "aria-checked": String(k === at), "data-tab": k, onclick: () => to(k) }, name())));
  const body = at === "overview" ? accessPage(c) : at === "lan" ? [...lanPage(c), ...permPage(c, "net.lan", false)] : permPage(c, at);
  return [h("div", { class: "as-tabbar as-page-tabs" }, tabs), ...body];
}

/** What goes with the plugin, in words: the permissions it keeps until it is removed. */
export function fixedPermissions(perms = {}) {
  return [
    (perms.net || []).length && t("Connect to: {hosts}", { hosts: perms.net.map((r) => (r.startsWith("$config.") ? t("the address you enter") : r)).join(", ") }),
    (perms.images || []).length && (perms.images.includes("*") ? t("Show images from any website") : t("Show images from {sites}", { sites: perms.images.join(", ") })),
    perms.storage && t("Keep its own data on this PC"),
    perms.system && t("Read CPU, memory and disk usage"),
    perms.notify && t("Show notifications"),
    perms.label && t("Show text in the tray icon and pills"),
    (perms["ai.usage"] || []).length && t("Read your usage of {services}", { services: perms["ai.usage"].join(", ") }),
    perms.otp && t("Keep two-step sign-in keys"),
    perms.lock && t("Lock itself with Windows Hello"),
    perms.netinfo && t("Watch when the network goes down"),
    perms.git && t("Run Git in the repositories you add"),
    (perms.video || []).length && t("Play videos from {providers}", { providers: perms.video.join(", ") }),
    perms.cursor && t("Know where the pointer is while it shows"),
    perms.share && t("Read what the widgets you chose share"),
  ].filter(Boolean);
}

/**
 * For the widget's Permissions (settings.js): a button to Settings › Permissions when its plugin
 * has one the user may take back (perm.rs REVOCABLE), else nothing. `open` closes the drawer
 * without saving, as Cancel does, and opens Settings there.
 */
export function permissionsLink(perms, open) {
  const some = ["lan", "net.lan", "clipboard", "media", "keys", "commands"].some((k) => (Array.isArray(perms[k]) ? perms[k].length : perms[k]));
  return some && open ? h("p", { class: "d-note" }, h("button", { class: "btn small", onclick: open }, t("Turn some off…"))) : "";
}

// The overview's columns, in REVOCABLE's order: [perm, header].
const COLUMNS = [
  ["net.lan", () => t("Devices on the network")],
  ["lan", () => t("Send and receive on LAN")],
  ["keys", () => t("Keyboard")],
  ["media", () => t("What is playing")],
  ["clipboard", () => t("Clipboard")],
  ["commands", () => t("Commands")],
];

/**
 * Settings › Permissions › Overview: a table, a plugin a row and a kind of permission a column.
 * A permission is a switch in its cell; one of several parts (lan's scopes, each command) a
 * switch for them all, half on when some are off. Under the table, the plugin picked
 * (`pick.id`, its row filled): what goes with it and what it did, from the access log.
 * `ctx`: { s, env, group, item, pick: { id } }.
 */
export function accessPage(ctx) {
  const { s, env, group, item, pick, to } = ctx;
  const root = h("div", { class: "access-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));
  const said = (e) => env.notify(e?.message || String(e));
  let everyone = false;

  const nameOf = (id) => text(s.plugins?.[id]?.name) || id;
  async function draw() {
    let list, log;
    try {
      list = await env.invoke("access_plugins");
    } catch (e) {
      root.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
      return;
    }
    const fixedOf = (id) => fixedPermissions(s.plugins?.[id]?.permissions);
    const known = list.filter((p) => Object.keys(p.perms).length || fixedOf(p.id).length).sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));
    if (!known.length) return root.replaceChildren(group(null, null, h("div", { class: "as-row as-empty" }, t("No plugin asks for any permission."))));
    const some = known.filter((p) => Object.keys(p.perms).length);
    const rest = known.length - some.length;
    const rows = everyone || !some.length ? known : some;
    if (!known.some((p) => p.id === pick.id)) pick.id = rows[0].id;
    if (!rows.some((p) => p.id === pick.id)) everyone = true;
    try {
      log = await env.invoke("access_log", { plugin: pick.id, perm: null, limit: 100 });
    } catch {
      log = [];
    }
    const id = pick.id;
    const mine = known.find((p) => p.id === id);
    // lan's Allowed devices name the devices Settings knows: paired, found now, seen before.
    const devs = mine.perms.lan ? await env.invoke("lan_settings").then((r) => r.devices).catch(() => null) : null;
    if (id !== pick.id) return;
    const set = async (plugin, perm, scope, on) => {
      try {
        await env.invoke("access_set_scope", { plugin, perm, scope, on });
      } catch (e) {
        said(e);
      }
      draw();
    };
    const cell = (p, perm) => {
      const g = p.perms[perm];
      if (!g) return h("td", { class: "pt-none", "aria-label": t("Does not ask") }, "—");
      if (g.asks.length === 1 && g.asks[0] === WHOLE) {
        const box = h("input", { type: "checkbox", class: "f-switch", "aria-label": `${nameOf(p.id)}: ${COLUMNS.find(([k]) => k === perm)[1]()}` });
        box.checked = g.granted.includes(WHOLE);
        box.onchange = () => set(p.id, perm, WHOLE, box.checked);
        return h("td", {}, box);
      }
      // Several parts (lan's scopes, each command): one switch for them all, half when some are
      // off; each part is under the table once the plugin is picked.
      const all = h("input", { type: "checkbox", class: "f-switch", "aria-label": `${nameOf(p.id)}: ${COLUMNS.find(([k]) => k === perm)[1]()}`,
        title: t("{on} of {n} on; pick the plugin to turn each one", { on: g.granted.length, n: g.asks.length }) });
      all.checked = g.granted.length === g.asks.length;
      all.indeterminate = g.granted.length > 0 && !all.checked;
      all.onchange = async () => {
        for (const scope of g.asks) {
          if (g.granted.includes(scope) !== all.checked) await env.invoke("access_set_scope", { plugin: p.id, perm, scope, on: all.checked }).catch(said);
        }
        draw();
      };
      return h("td", {}, all);
    };
    const tr = (p) => {
      const name = h("button", { class: "pt-name", title: p.id }, nameOf(p.id));
      name.onclick = () => ((pick.id = p.id), draw());
      const n = fixedOf(p.id).length;
      return h("tr", { class: p.id === id ? "sel" : "" }, h("td", {}, name), ...COLUMNS.map(([perm]) => cell(p, perm)), h("td", { class: n ? "" : "pt-none" }, n ? String(n) : "—"));
    };
    const table = h("div", { class: "pt-wrap" }, h("table", { class: "perm-table" },
      // A column's name opens its tab, where each plugin's switch has its words and its log.
      h("thead", {}, h("tr", {}, h("th", {}, t("Plugin")), ...COLUMNS.map(([perm, label]) => h("th", {}, to
        ? h("button", { type: "button", class: "pt-col", title: t("Open its tab"), onclick: () => to(perm === "net.lan" ? "lan" : perm) }, label())
        : label())),
        h("th", { title: t("Agreed to when it was installed. To take these back, uninstall the plugin.") }, t("Built in")))),
      h("tbody", {}, ...rows.map(tr))));
    const more = rest ? h("button", { class: "btn small" }, everyone ? t("Only plugins with switches") : t("Show {n} more, with only built-in permissions", { n: rest })) : "";
    if (more) more.onclick = () => ((everyone = !everyone), draw());
    const why = t("What each plugin may do on this computer. A switch applies at once, and an update does not turn it on again. Pick a plugin for its built-in permissions and what it did.");
    const out = [group(null, why, table, more ? h("div", { class: "as-row as-empty" }, more) : "")];

    // The plugin picked: its parts one by one, what goes with it, its log.
    const parts = Object.entries(mine.perms).filter(([, g]) => !(g.asks.length === 1 && g.asks[0] === WHOLE));
    const fixed = fixedOf(id);
    const clear = h("button", { class: "btn small" }, t("Clear log"));
    clear.onclick = async () => {
      await env.invoke("access_clear", { plugin: id }).catch(said);
      draw();
    };
    out.push(group(nameOf(id), id,
      ...parts.flatMap(([perm, g]) => g.asks.map((scope) => switchRow(ctx, draw, id, perm, scope, g.granted))),
      ...(mine.perms.lan ? allowedDevices(ctx, draw, id, mine.perms.lan.devices, devs) : []),
      h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Built in")),
        h("div", { class: "as-desc" }, fixed.length ? fixed.join(" · ") : t("Nothing else."))))));
    out.push(group(t("Activity"), t("What it did with the permissions above in the last 30 days, and what it was refused. Never what it read or sent."),
      ...(log.length ? [item(t("Its log"), "", clear), ...log.map((e) => logRow(e, false))] : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))])));
    root.replaceChildren(...out);
  }
  draw();
  return [root];
}
