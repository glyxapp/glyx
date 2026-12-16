// Settings › Permissions › Local network (docs/lan-drop.md §6.5, §6.6): the shell's own controls of sending on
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

export const ACTIONS = {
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
  sendDropped: () => t("asked to send dropped files"),
  preview: () => t("showed a received picture"),
  askReceive: () => t("asked to let others send"),
  stopReceiving: () => t("stopped receiving"),
  block: () => t("blocked a device"),
  unblock: () => t("let a device send again"),
  grant: () => t("access changed"),
  clear: () => t("log cleared"),
};

/** `ctx`: { env, group, item, open(plugin)? }, `open` going to Settings › Permissions for that
 * plugin. Its rows, as Settings' other pages give them (a list). */
export function lanPage(ctx) {
  const { env, group, item, open } = ctx;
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

    const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
    const out = [
      group(t("This computer on the network"),
        t("Files and messages go straight between devices of your network, never through a server. Devices with LocalSend (phones, other computers) see this one too."),
        item(t("Others may send to me"), t("Glyx asks you before each file that comes in, in a window of its own."), receive, { now: true }),
        item(t("Name others see"), "", name, { now: true }),
        item(t("Received files go to"), h("span", { class: "as-desc mono" }, s.folder), h("div", { class: "as-btns" }, change, reset), { now: true }),
        h("div", { class: "as-row" }, h("div", { class: "as-text" }, h("div", { class: "as-desc" }, state)))),
    ];

    // The devices: paired, blocked, found now; and when pairings were made and undone.
    const d = { withoutAsking: [], ...(s.devices || { paired: [], blocked: [], found: [], history: [] }) };
    const act = (cmd, args) => async () => {
      try {
        await env.invoke(cmd, args);
      } catch (e) {
        said(e);
      }
      draw();
    };
    const btn = (label, onclick) => {
      const b = h("button", { class: "btn small" }, label);
      b.onclick = onclick;
      return b;
    };
    const HOW = { paired: () => t("paired by code"), group: () => t("paired by your sync group"), unpaired: () => t("unpaired") };
    const devRows = [
      h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Paired computers")))),
      ...(d.paired.length
        ? d.paired.map((p) => item(p.name, t("Paired {when}", { when: when(p.at) }), btn(t("Unpair"), act("lan_unpair", { id: p.id })), { now: true }))
        : [h("div", { class: "as-row as-empty" }, t("None yet. Two computers with Glyx pair from Send on LAN, by comparing a code."))]),
      h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Blocked")))),
      ...(d.blocked.length
        ? d.blocked.map((p) => item(p.name, t("Nothing it sends is asked or taken."), btn(t("Unblock"), act("lan_block", { id: p.id, on: false })), { now: true }))
        : [h("div", { class: "as-row as-empty" }, t("No device is blocked."))]),
    ];
    // Said in the dialog of a text or of files (Always from this device): only a device that proved who it is.
    const QUIET = (p) => {
      if (p.texts && p.files) return t("Its texts and files come in without asking.");
      return p.files ? t("Its files come in without asking; its texts are asked about.") : t("Its texts go straight into the chat; its files are asked about.");
    };
    if (d.withoutAsking.length) {
      devRows.push(h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Without asking")))),
        ...d.withoutAsking.map((p) => item(p.name, QUIET(p), btn(t("Ask again"), act("lan_ask_again", { id: p.id })), { now: true })));
    }
    if (d.found.length) {
      devRows.push(h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("On the network now")))),
        ...d.found.map((p) => item(p.name, p.model || "", btn(t("Block"), act("lan_block", { id: p.id, on: true })), { now: true })));
    }
    if (d.history.length) {
      devRows.push(h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, t("Pairing history")))),
        ...d.history.slice(0, 30).map((e) => h("div", { class: "as-row" },
          h("div", { class: "as-text" }, h("div", { class: "as-label" }, e.name), h("div", { class: "as-desc" }, (HOW[e.what] || (() => e.what))())),
          h("div", { class: "as-ctl as-value" }, when(e.at)))));
    }
    out.push(group(t("Devices"), t("The computers paired with this one, and the devices that may not send to it. Kept on this computer only."), ...devRows));

    const why = t("What each plugin may do on your local network. Turn a part off and the plugin is refused at once; what it did stays in the activity below.");
    out.push(group(t("Plugins with access"), why,
      ...(s.plugins.length
        ? s.plugins.flatMap((p) => [
          h("div", { class: "as-row as-sub" }, h("div", { class: "as-text" }, h("div", { class: "as-label" }, text(p.name) || p.id), h("div", { class: "as-desc mono" }, p.id)),
            open ? h("div", { class: "as-ctl" }, btn(t("All its permissions…"), () => open(p.id))) : ""),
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
  return [root];
}
