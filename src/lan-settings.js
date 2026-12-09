// Settings › Local network (docs/lan-drop.md §6.5, §6.6): the shell's own controls of sending on
// the LAN, which no plugin draws or reaches. Whether others may send here, this computer's name,
// where files go; each plugin's `lan` scopes, which the user turns on and off one by one; and the
// access log: which plugin did what, with which device, when (never what was in it). Every change
// applies at once (lan_cmd.rs), as the user makes it.

import { h } from "./dom.js";
import { text } from "./text.js";
import { t } from "./i18n.js";

const SCOPES = {
  peers: () => [t("See nearby devices"), t("The names of the devices on your local network; never their addresses.")],
  messages: () => [t("Message itself on paired devices"), t("Data to the same plugin on a device you paired.")],
  files: () => [t("Send files you pick, see files received"), t("You pick every file in Windows' own window, and accept every file that comes in.")],
};

const ACTIONS = {
  peers: () => t("listed nearby devices"),
  rescan: () => t("searched the network again"),
  send: () => t("asked to send"),
  transfers: () => t("read its transfers"),
  cancel: () => t("cancelled a transfer"),
  open: () => t("opened a received file"),
  reveal: () => t("showed a received file in its folder"),
  status: () => t("read whether it runs"),
  wait: () => t("listened for changes"),
  pair: () => t("paired with a computer"),
  unpair: () => t("unpaired a computer"),
  message: () => t("sent a message"),
  inbox: () => t("took the messages that came"),
  share: () => t("shared files by link"),
  shareStop: () => t("stopped sharing by link"),
  grant: () => t("access changed"),
  clear: () => t("log cleared"),
};

/** `ctx`: { env, group, item }. */
export function lanPage(ctx) {
  const { env, group, item } = ctx;
  const root = h("div", { class: "lan-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));
  let filter = "";
  const said = (e) => env.notify(e?.message || String(e));

  async function draw() {
    let s, log;
    try {
      [s, log] = await Promise.all([env.invoke("lan_settings"), env.invoke("access_log", { plugin: filter || null, perm: null, limit: 200 })]);
    } catch (e) {
      root.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
      return;
    }
    const set = async (patch) => {
      try {
        await env.invoke("lan_settings_set", { patch });
      } catch (e) {
        said(e);
      }
      draw();
    };

    const receive = h("select", { class: "f-input" },
      h("option", { value: "off" }, t("No one (send only)")),
      h("option", { value: "open" }, t("While a page uses it")),
      h("option", { value: "always" }, t("Always, also in the tray")));
    receive.value = s.receive;
    receive.onchange = () => set({ receive: receive.value });

    const name = h("input", { class: "f-input", value: s.name, maxlength: 64, spellcheck: "false" });
    name.onchange = () => name.value.trim() && set({ name: name.value.trim() });

    const change = h("button", { class: "btn small" }, t("Change…"));
    change.onclick = async () => {
      const dir = await env.invoke("lan_pick_folder").catch(said);
      if (dir) set({ folder: dir });
    };
    const reset = s.customFolder ? h("button", { class: "btn small" }, t("Default")) : "";
    if (reset) reset.onclick = () => set({ folder: "" });

    const st = s.status || {};
    const state = st.network === "public"
      ? t("Off: Windows calls this network Public (a café or an airport). Glyx reaches no device on it.")
      : st.network === "none" ? t("Off: not on a network now.")
      : st.error ? t("Not running: {error}", { error: st.error })
      : st.running ? (st.receiving ? t("Running: devices can find this computer and send to it.") : t("Running: this computer finds devices and sends; nothing can be sent to it."))
      : t("Not running now. It runs while a page of a plugin uses it, or always if you choose so.");

    const out = [
      group(t("This computer on the network"),
        t("Files and messages go straight between devices of your network, never through a server. Devices with LocalSend (phones, other computers) see this one too."),
        item(t("Others may send to me"), t("Glyx asks you before each file that comes in, in a window of its own."), receive, { now: true }),
        item(t("Name others see"), "", name, { now: true }),
        item(t("Received files go to"), h("span", { class: "as-desc mono" }, s.folder), h("div", { class: "as-btns" }, change, reset), { now: true }),
        h("div", { class: "as-row" }, h("div", { class: "as-text" }, h("div", { class: "as-desc" }, state)))),
    ];

    const why = t("What each plugin may do on your local network. Turn a part off and the plugin is refused at once; what it did stays in the activity below.");
    out.push(group(t("Plugins with access"), why,
      ...(s.plugins.length
        ? s.plugins.flatMap((p) => [
          h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, text(p.name) || p.id), h("div", { class: "as-desc mono" }, p.id))),
          ...p.asks.map((scope) => {
            const [label, note] = (SCOPES[scope] || (() => [scope, ""]))();
            const box = h("input", { type: "checkbox", class: "f-switch" });
            box.checked = p.granted.includes(scope);
            box.onchange = async () => {
              try {
                await env.invoke("access_set_scope", { plugin: p.id, perm: "lan", scope, on: box.checked });
              } catch (e) {
                said(e);
              }
              draw();
            };
            return item(label, note, box, { now: true });
          }),
        ])
        : [h("div", { class: "as-row as-empty" }, t("No plugin asks for your local network."))])));

    const pick = h("select", { class: "f-input" }, h("option", { value: "" }, t("Every plugin")),
      ...[...new Set([...s.plugins.map((p) => p.id), ...log.map((e) => e.plugin)])].filter((p) => p && p !== "*").map((p) => h("option", { value: p }, p)));
    pick.value = filter;
    pick.onchange = () => {
      filter = pick.value;
      draw();
    };
    const clear = h("button", { class: "btn small" }, t("Clear log"));
    clear.onclick = async () => {
      await env.invoke("access_clear", { plugin: filter || null }).catch(said);
      draw();
    };
    const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
    const rows = log.map((e) => {
      const what = (ACTIONS[e.action] || (() => e.action))();
      const bits = [e.target, e.detail].filter(Boolean).join(" · ");
      const count = e.count > 1 ? t("{n} times, from {from}", { n: e.count, from: when(e.first) }) : "";
      return h("div", { class: `as-row lan-log${e.ok ? "" : " refused"}` },
        h("div", { class: "as-text" },
          h("div", { class: "as-label" }, h("span", { class: "mono" }, e.plugin), " ", what, e.ok ? "" : h("span", { class: "as-now" }, t("Refused"))),
          h("div", { class: "as-desc" }, [bits, e.ok ? "" : e.reason, count].filter(Boolean).join(" — "))),
        h("div", { class: "as-ctl as-value" }, when(e.last)));
    });
    out.push(group(t("Activity"), t("Everything plugins did on your local network in the last 30 days, kept on this computer. Never what a message or a file held."),
      item(t("Show"), "", h("div", { class: "as-btns" }, pick, clear)),
      ...(rows.length ? rows : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))])));
    root.replaceChildren(...out);
  }
  draw();
  return root;
}
