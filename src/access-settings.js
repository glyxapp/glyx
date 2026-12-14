// Settings › Permissions (docs/lan-drop.md §6.3 to §6.5), a group of pages in Settings' list:
// Local network (lan-settings.js, with net.lan's part from here), one page per kind of
// permission the user may take back (permPage: Keyboard, What is playing, Clipboard, Commands),
// and By plugin (accessPage): one plugin at a time, everything it may do. What the user can take back after installing it (perm.rs REVOCABLE: lan scope by scope,
// net.lan, clipboard, media, keys, and each command of another package), each a switch that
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
};

const PERM_NAMES = {
  lan: () => t("Send on LAN"),
  "net.lan": () => t("Local network"),
  clipboard: () => t("Clipboard"),
  media: () => t("What is playing"),
  keys: () => t("Keys"),
  commands: () => t("Commands"),
  access: () => t("Permissions"),
};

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
  commands: () => [t("Commands"), t("Plugins that run another package's command with text they give. Glyx asks you first when it was not your click or key.")],
  "net.lan": () => [t("Devices by address"), t("Plugins that reach addresses on your local network, such as a router, a NAS or a printer. Off, a plugin reaches only sites on the internet.")],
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

/**
 * The pages of Settings' Permissions group, as app-settings.js lists its sections: [id, label,
 * page, group]. `ctx`: { s, env, group, item, pick: { id }, go(id) }.
 */
export function permissionSections(ctx) {
  const open = (plugin) => ((ctx.pick.id = plugin), ctx.go("access"));
  const c = { ...ctx, open };
  const cap = t("Permissions");
  return [
    ["lan", t("Local network"), () => [...lanPage(c), ...permPage(c, "net.lan", false)], cap],
    ...["keys", "media", "clipboard", "commands"].map((k) => [k, KINDS[k]()[0], () => permPage(c, k), cap]),
    ["access", t("By plugin"), () => accessPage(c), cap],
  ];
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

/** The plugins the picker offers: every one that asks for anything, by name. */
function choices(s) {
  return Object.entries(s.plugins || {})
    .filter(([, m]) => Object.keys(m.permissions || {}).some((k) => k !== "unknown"))
    .map(([id, m]) => ({ id, name: text(m.name) || id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function accessPage(ctx) {
  const { s, env, group, item, pick } = ctx;
  const list = choices(s);
  if (!list.length) return [group(null, null, h("div", { class: "as-row as-empty" }, t("No plugin asks for any permission.")))];
  if (!list.some((p) => p.id === pick.id)) pick.id = list[0].id;
  const said = (e) => env.notify(e?.message || String(e));

  const select = h("select", { class: "f-input" }, ...list.map((p) => h("option", { value: p.id }, p.name)));
  select.value = pick.id;
  select.onchange = () => {
    pick.id = select.value;
    draw();
  };
  const why = t(
    "What each plugin may do on this computer. Turn a part off and the plugin is refused at once, until you turn it on again; what it did stays in its log. Kept on this computer only.");
  const head = group(null, why,
    item(t("Plugin"), h("span", { class: "as-desc mono" }, pick.id), select));
  const body = h("div", { class: "access-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));

  async function draw() {
    const id = pick.id;
    const m = s.plugins?.[id] || {};
    let all, log;
    try {
      [all, log] = await Promise.all([env.invoke("access_plugins"), env.invoke("access_log", { plugin: id, perm: null, limit: 100 })]);
    } catch (e) {
      body.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
      return;
    }
    if (id !== pick.id) return;
    const mine = all.find((p) => p.id === id)?.perms || {};
    const out = [];

    // The switches, in the order REVOCABLE has them.
    const rows = Object.entries(mine).flatMap(([perm, g]) => g.asks.map((scope) => switchRow(ctx, draw, id, perm, scope, g.granted)));
    out.push(group(t("You can turn off"), t("Each applies at once. Updating the plugin does not turn on again what you turned off."),
      ...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("Nothing: this plugin asks for nothing you can take back one by one."))])));

    const fixed = fixedPermissions(m.permissions);
    if (fixed.length) {
      out.push(group(t("Comes with the plugin"), t("Agreed to when it was installed. To take these back, uninstall the plugin."),
        ...fixed.map((line) => h("div", { class: "as-row" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, line))))));
    }

    const clear = h("button", { class: "btn small" }, t("Clear log"));
    clear.onclick = async () => {
      await env.invoke("access_clear", { plugin: id }).catch(said);
      draw();
    };
    const entries = log.map((e) => logRow(e, false));
    out.push(group(t("Activity"), t("What it did with the permissions above in the last 30 days, and what it was refused. Never what it read or sent."),
      ...(entries.length ? [item(t("Its log"), "", clear), ...entries] : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))])));
    body.replaceChildren(...out);
  }
  draw();
  return [head, body];
}
