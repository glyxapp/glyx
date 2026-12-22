// Settings › Sync (docs/sync.md §10). Off: the setup (sync-setup.js). On: how it goes, what waits
// for the user, the way it works, the group's computers, and rows that open the rest as pages
// under this one: which computers have what (sync-data.js), the account (sync-account.js) and what
// sync did. The host does the work (sync_cmd.rs); a passphrase or a code typed here goes to it
// and is kept nowhere in the page.

import { ask, modal } from "./dialog.js";
import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { text } from "./text.js";
import { footLink, headed, linkRow, statePanel, subHead, withIcon } from "./settings-parts.js";
import { showCode } from "./sync-codes.js";
import { accountRows, askForm } from "./sync-account.js";
import { apart, clearTicks, columns, dataView, outsideText, rowsOf } from "./sync-data.js";
import { lookNode } from "./sync-look.js";
import { PUBLIC_SERVER, WAYS, syncSetup } from "./sync-setup.js";
import { noteSyncStatus } from "./sync-strip.js";
import { hostText, t } from "./i18n.js";

const STATES = {
  ok: t("Up to date"),
  syncing: t("Syncing…"),
  offline: t("The server cannot be reached; changes wait here"),
  paused: t("Paused"),
  held: t("A change from another computer waits for you"),
  error: t("Something is wrong"),
  removed: t("This computer was removed from the group"),
  off: t("Off"),
};

/** What a line of the log says (service.rs `say_log`). */
const DID = {
  sent: t("Sent"), received: t("Received"), merged: t("Merged"), held: t("Held back"), rejected: t("Did not open"), differed: t("Fetched again"),
  offline: t("The server cannot be reached"), online: t("Back online"), error: t("Error"), joined: t("Joined the group"), started: t("Started a group"),
  left: t("Left the group"), paused: t("Paused"), resumed: t("Resumed"), removed: t("Removed by another computer"),
  password: t("The account's password was changed"),
  reset: t("The server went back to an earlier state: this computer met it again from the start, and nothing was taken out"),
  stale: t("Back after more than 180 days: where this computer changed a list too, items deleted elsewhere meanwhile may return"),
  resealed: t("Sealed everything in the folder again with the new key"),
  "space key": t("Changed the key of data only some computers have, as one of them no longer gets it"),
  outdated: t("Not taken (written with a key from before a computer was removed); this computer's sent in its place:"),
  moved: t("Changed which computers have"), device: t("A computer joined"), rotated: t("The group's key was changed, after a computer was removed on the web"),
  restored: t("Brought back an earlier version of"),
  unfit: t("Not put in this dashboard (with it, glyx.yml would not be valid here, or could not be written); this computer's waits:"),
  adopted: t("Took over what a computer that was replaced kept as its own"), forgotten: t("Let go of what a computer that is gone kept as its own"),
};

/** The dot beside each state (settings-parts.js statePanel). */
const LEVEL = { ok: "ok", syncing: "ok", offline: "warn", held: "warn", error: "bad" };

/** How a computer came into the group, and when: in its row of Computers. */
const HOW = {
  first: (when) => t("made the group {when}", { when }),
  invite: (when) => t("joined with an invite {when}", { when }),
  recovery: (when) => t("joined with the recovery key {when}", { when }),
  login: (when) => t("signed in {when}", { when }),
  code: (when) => t("joined with the group's code {when}", { when }),
};
/** The same, said of a computer new in the group. */
const JOINED = {
  first: (when) => t("It made the group {when}.", { when }),
  invite: (when) => t("It joined with an invite {when}.", { when }),
  recovery: (when) => t("It joined with the recovery key {when}.", { when }),
  login: (when) => t("It signed in {when}.", { when }),
  code: (when) => t("It joined with the group's code {when}.", { when }),
};
const when = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** "3 entries": a count of the things a widget keeps (a list, a notebook, a table). */
const entries = (n) => (n === 1 ? t("{n} entry", { n }) : t("{n} entries", { n }));

const ago = (ms) => {
  if (!ms) return t("never");
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return t("{n} s ago", { n: s });
  if (s < 3600) return t("{n} min ago", { n: Math.round(s / 60) });
  if (s < 86400) return t("{n} h ago", { n: Math.round(s / 3600) });
  return new Date(ms).toLocaleDateString();
};

/** Asks for one line of text; resolves to it, or null when dismissed. */
function askText(title, message, value = "") {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      close?.();
      resolve(v);
    };
    const close = modal(title, (body) => {
      const input = h("input", { class: "f-input", type: "text", autocomplete: "off", spellcheck: "false", "aria-label": title, value, maxlength: "80" });
      body.append(h("form", { class: "pin-form", onsubmit: (e) => (e.preventDefault(), finish(input.value.trim() || null)) },
        h("p", { class: "m-text" }, message), input,
        h("div", { class: "d-actions" }, h("button", { class: "btn", type: "button", onclick: () => finish(null) }, t("Cancel")),
          h("button", { class: "btn primary", type: "submit" }, t("OK")))));
      setTimeout(() => input.select());
    }, () => finish(null));
  });
}

/**
 * The earlier versions the server keeps of what widgets sync: pick a widget and one of its keys,
 * look at what it held, bring it back. `keys`: each plugin's keys (sync_keys); `names`: the
 * computers by id, to say who wrote a version; `nameOf(plugin)`: the widget's name.
 */
function versionsDialog(env, keys, names, nameOf, done) {
  modal(t("Earlier versions"), (body, shut) => {
    const which = h("select", { class: "f-input", "aria-label": t("Widget") }, ...Object.keys(keys).map((p) => h("option", { value: p }, nameOf(p))));
    const pick = h("select", { class: "f-input", "aria-label": t("What to look at") });
    const fill = () => pick.replaceChildren(...keys[which.value].map((k) => h("option", { value: k }, k)));
    const list = h("div", { class: "sync-versions" });
    const load = async () => {
      list.replaceChildren(h("div", { class: "as-row as-empty" }, t("Loading…")));
      let all;
      try {
        all = await env.invoke("sync_versions", { plugin: which.value, key: pick.value });
      } catch (e) {
        list.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
        return;
      }
      if (!all.length) {
        list.replaceChildren(h("div", { class: "as-row as-empty" },
          t("The server keeps no earlier version of this: it was written once, or its earlier versions ran out.")));
        return;
      }
      list.replaceChildren(...all.map((v) => {
        const seen = h("div", { class: "sync-version-text" });
        const look = h("button", { class: "btn small" }, t("Look"));
        look.onclick = async () => {
          const r = await env.invoke("sync_version", { plugin: which.value, key: pick.value, seq: v.seq }).catch((e) => ({ text: e?.message || String(e) }));
          seen.replaceChildren(lookNode(r));
        };
        const back = h("button", { class: "btn small primary" }, t("Bring back"));
        back.onclick = async () => {
          back.disabled = true;
          try {
            const did = await env.invoke("sync_restore", { plugin: which.value, key: pick.value, seq: v.seq });
            env.notify(did ? t("Brought back, on every computer. What this computer held was backed up first.")
              : t("There was nothing in that version to bring back."));
            shut();
            done();
          } catch (e) {
            env.notify(e?.message || String(e));
            back.disabled = false;
          }
        };
        return h("div", { class: "as-row sync-version" }, h("div", { class: "sync-version-head" },
          h("span", {}, t("{when} · written on {name}", { when: when(v.at), name: names[v.by] || t("a computer no longer here") })),
          h("div", { class: "as-btns" }, look, back)), seen);
      }));
    };
    pick.onchange = load;
    which.onchange = () => (fill(), load());
    fill();
    body.append(h("p", { class: "m-text" }, `${t("A list, a notebook or a table gets back the entries it had then and loses none it has now.")} `
      + t("A single value (a text, a number) is put back as it was; the one it replaces is kept under Replaced by a later change.")), which, pick, list);
    load();
  }, () => {});
}

/**
 * Asks for a new password, and for the one the account has now or, forgotten, the recovery key,
 * and changes it; the second step's code too when the server asks (sync-account.js `askForm`).
 * Resolves to true once changed, or null when dismissed.
 */
function changePassword(env) {
  return askForm({ title: t("Change the password"), submit: t("Change"),
    lines: [`${t("Your data is not sealed again and your other computers notice nothing: only signing in changes.")} `
      + t("With neither the password nor the recovery key, nobody can set a new one, the server included.")],
    fields: [{ name: "old", label: t("The password now"), type: "password", autocomplete: "current-password" },
      { name: "recovery", label: t("Forgotten it? The recovery key instead") },
      { name: "password", label: t("New password, at least 8 characters"), type: "password", autocomplete: "new-password" }],
    run: (v) => env.invoke("sync_password", { old: v.old, recovery: v.recovery.trim(), password: v.password, second: v.code || null }) });
}

/**
 * The page.
 * @param {{ env: { invoke: Function, notify(m: string): void }, group: Function, item: Function,
 *   nameOf?: (plugin: string) => string, go?: (page: string) => void, ticks?: object }} ctx
 * `go`: opens another page of Settings; `ticks`: what is ticked on Manage synced data and not
 * applied yet (sync-data.js), kept while Settings is open.
 */
export function syncPage(ctx) {
  const { env, group, item, nameOf = (id) => id, go = () => {}, ticks = {} } = ctx;
  const root = h("div", { class: "sync-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));
  /** The status last drawn: a choice of the setup, or a page under this one, draws from it with nothing fetched. */
  let last = null;
  /** The page under this one that is open: "data", "account", "activity"; "" for this one. */
  let view = "";
  const said = (e) => env.notify(e?.message || String(e));
  const call = async (cmd, args, after = true) => {
    try {
      const out = await env.invoke(cmd, args);
      if (after) draw();
      return out ?? true;
    } catch (e) {
      said(e);
      return null;
    }
  };
  const button = (label, run, kind = "") => {
    const b = h("button", { class: `btn small ${kind}` }, label);
    b.addEventListener("click", async () => {
      b.disabled = true;
      // A run that throws must not leave the button off for good.
      try {
        await run();
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  /** Opens page `id` under this one, or comes back: from its top, or to the row that opened it. */
  const show = async (id) => {
    const from = view;
    view = id;
    await render(last);
    if (id) root.closest?.(".as-content")?.scrollTo?.(0, 0);
    root.querySelector(id ? ".sp-back" : `[data-view="${from}"]`)?.focus?.();
  };
  const setup = syncSetup({ env, group, item, button, said, draw: () => draw(), redraw: (focus) => (render(last), root.querySelector(focus)?.focus()), held: ticks, choose: () => show("data") });
  /** Out of the group: nothing ticked for it is left to apply. */
  const out = async () => {
    clearTicks(ticks);
    view = "";
    await call("sync_leave");
  };

  /** Manage synced data, for the group's `devices` or, with none, for sync that is not on yet. */
  async function data(devices, plugins, away = []) {
    const spaces = devices ? await env.invoke("sync_spaces").catch(() => null) : { spaces: [] };
    const sharing = plugins.filter((p) => p.shared?.length);
    const collections = Object.fromEntries(await Promise.all(sharing.map(async (p) => [p.plugin, await env.invoke("sync_collections", { plugin: p.plugin }).catch(() => [])])));
    const cols = columns(devices || {});
    const me = devices?.devices?.find((d) => d.id === devices.me)?.name || last.host || t("This computer");
    const labels = (p) => p.here.map((l) => text(l)).join(", ");
    const kept = away.filter((o) => o.kept).map((o) => outsideRow(o));
    return [...dataView({ cols, rows: spaces && rowsOf({ cols, plugins, spaces, collections, nameOf }), held: ticks, me, button, group, back: () => show(""),
      here: [t("The window, the tray and pills, the moments, and a page written with sync: false."),
        ...plugins.filter((p) => p.here?.length).map((p) => `${nameOf(p.plugin)}: ${labels(p)}.`)],
      apply: !devices ? null : async (items, again) => {
        try {
          if (items.length) await env.invoke("sync_spread", { items });
          for (const r of again) {
            await env.invoke(r.collection == null ? "sync_plugin" : "sync_collection", { plugin: r.plugin, ...(r.collection == null ? {} : { collection: r.collection }), synced: true });
          }
          clearTicks(ticks);
          env.notify(t("Applied. Your other computers follow when they next sync."));
        } catch (e) {
          said(e);
        }
        await draw();
      } }),
    ...(kept.length ? [group(t("Kept here, no longer synced"), null, ...kept)] : [])];
  }

  /** What this computer holds and is no longer given: the user says whether it stays. */
  const outsideRow = (o) => item(o.plugins.map(nameOf).join(", "), outsideText(o), h("div", { class: "as-btns" },
    o.kept ? "" : button(t("Keep here"), () => call("sync_outside_set", { id: o.id, keep: true })),
    button(t("Delete here…"), async () => {
      const q = t("Delete this computer's copy of {what}? The computers that sync it keep theirs.", { what: o.plugins.map(nameOf).join(", ") });
      if (await ask(q, [[t("Delete here"), "danger", true], [t("Cancel"), "", false]])) await call("sync_outside_set", { id: o.id, keep: false });
    })));

  /** What sync did, and a check that both sides hold the same. */
  async function activity(status) {
    const m = status.member;
    const [log, devices] = await Promise.all([env.invoke("sync_log").catch(() => ({ entries: [], file: "" })), env.invoke("sync_devices").catch(() => ({}))]);
    const told = (e) => {
      const did = DID[e.what] || e.what;
      const what = e.plugin === "@config" ? t("{did} the dashboard", { did }) : e.plugin ? `${did} ${nameOf(e.plugin)} “${e.key}”` : e.key ? `${did}: ${e.key}` : did;
      return `${what}${e.by ? ` · ${e.by}` : ""}`;
    };
    const logRows = (log.entries || []).slice(0, 40).map((e) => h("div", { class: "as-row sync-log" },
      h("span", { class: "sync-log-t" }, new Date(e.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })),
      h("span", { class: "sync-log-w" }, told(e))));
    const check = () => item(t("Compare"), m.folder ? t("Looks, entry by entry, whether this computer and the folder hold the same. Nothing is changed.")
      : t("Looks, entry by entry, whether this computer and the server hold the same. Nothing is changed."), button(t("Check"), async () => {
          // What a round would do now, with nothing done: all the same means the two sides hold the same.
          const found = await call("sync_check", {}, false);
          if (!found) return;
          const sum = (f) => found.reduce((a, p) => a + (p[f] || 0), 0);
          const rows = found.filter((p) => p.add || p.both || p.send).map((p) => `${nameOf(p.plugin)}: ${[
            p.add && t("{entries} to get", { entries: entries(p.add) }),
            p.both && t("{entries} that differ", { entries: entries(p.both) }),
            p.send && t("{entries} to send", { entries: entries(p.send) })].filter(Boolean).join(", ")}`);
          const differ = { rows: rows.join("; ") };
          const same = { n: sum("same") };
          const msg = rows.length
            ? (m.folder ? t("Compared with the folder: {rows}. The next round brings them together.", differ)
              : t("Compared with the server: {rows}. The next round brings them together.", differ))
            : m.folder ? t("Compared with the folder, entry by entry: all {n} are the same here and there.", same)
              : t("Compared with the server, entry by entry: all {n} are the same here and there.", same);
          await ask(msg, [[t("OK"), "primary", true]]);
    }));
    const room = devices.used != null
      ? ` ${t("{kb} KB of {mb} MB on the server.", { kb: Math.ceil(devices.used / 1024), mb: Math.round(devices.quota / 1048576) })}` : "";
    return [subHead(t("Activity"), t("What sync did on this computer, the latest first: names of widgets and of what they keep, never the data itself."), t("Back to Sync"), () => show("")),
      group(t("Since Glyx started"), null,
        item(t("{pushed} sent, {pulled} received",
          { pushed: status.pushed || 0, pulled: status.pulled || 0 }), room.trim(), ""), check()),
      group(t("Log"), log.file ? t("All of it is in {file}", { file: log.file }) : null,
        ...(logRows.length ? logRows : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))]))];
  }

  /** The password, the second step and the email. */
  async function accountPage() {
    // A server from before the second step and the email has none.
    const account = await env.invoke("sync_account").catch(() => null);
    return [subHead(t("Account"), t("How you sign in on your computers."), t("Back to Sync"), () => show("")),
      group(t("Signing in"), null, item(t("Password"), t("Changed here, it is changed for every computer that signs in."), button(t("Change…"), async () => {
        if (await changePassword(env)) env.notify(t("The password is changed."));
      })), ...accountRows({ env, item, button }, account, draw))];
  }

  /** On: how it goes, what waits, the way it works, the computers, and what opens the rest. */
  async function on(status) {
    const m = status.member || {};
    const [devices, plugins, held, lost, copies, keys, away] = await Promise.all([
      env.invoke("sync_devices").catch((e) => ({ error: e?.message || String(e), devices: [], invites: [] })),
      env.invoke("sync_plugins").catch(() => []),
      env.invoke("sync_held").catch(() => []),
      env.invoke("sync_lost").catch(() => []),
      env.invoke("sync_copies").catch(() => []),
      env.invoke("sync_keys").catch(() => ({})),
      env.invoke("sync_outside").catch(() => []),
    ]);
    if (view === "data") return data(devices, plugins, away || []);
    const spaces = await env.invoke("sync_spaces").catch(() => null);
    const names = Object.fromEntries((devices.devices || []).map((d) => [d.id, d.name]));
    // A computer came into the group since this one last looked: said until the user has seen
    // it. One nobody invited is how a leaked password or code shows.
    // This computer looks like one of the group (the same PC, Windows or Glyx installed anew).
    const r = status.replaces;
    const replaceRows = r ? [item(t("This computer looks like {name}", { name: r.name }),
      `${t("The same PC as {name}, with Windows or Glyx installed again?", { name: r.name })} `
        + t("This computer can take over what {name} kept for itself, and take its place in the group ({name} is removed).", { name: r.name }),
      h("div", { class: "as-btns" }, button(t("It is not"), () => call("sync_replace", { take: false })),
        button(t("Take its place"), () => call("sync_replace", { take: true }), "primary")))] : [];
    const joinedRows = (status.joined || []).map((j) => item(t("{name} joined", { name: j.name }),
      `${(JOINED[j.via] || ((at) => t("It came in {when}.", { when: at })))(when(j.joined))} `
      + (m.folder
        ? t("If that was not you: remove it. Whoever has the group's code can come in again: if the code got out, give the group a new code (Computers › Group's code).")
        : t("If that was not you: remove it, then change your password and make no new invite until you know how it got in.")),
      h("div", { class: "as-btns" }, button(t("Not me: remove it"), async () => {
        if (await call("sync_device_remove", { device: j.id }, false)) await call("sync_joined_seen", { id: j.id });
      }), button(t("OK"), () => call("sync_joined_seen", { id: j.id }), "primary"))));
    // Two computers changed the same thing: the later one stands, the other is kept a month.
    const lostRows = lost.map((x) => item(`${nameOf(x.plugin)}: ${x.label ? text(x.label) : x.key}`,
      x.mine ? t("This computer's, replaced {ago}: {text}", { ago: ago(x.at), text: x.text })
        : t("Another computer's, replaced {ago}: {text}", { ago: ago(x.at), text: x.text }),
      h("div", { class: "as-btns" }, button(t("Forget"), () => call("sync_lost_decide", { plugin: x.plugin, key: x.key, restore: false })),
        button(t("Put it back"), () => call("sync_lost_decide", { plugin: x.plugin, key: x.key, restore: true })))));
    // This computer and the group both hold data: what joining adds, shown before it is done.
    const reviewRows = (status.review || []).map((p) => item(nameOf(p.plugin), `${[
      p.add ? t("{entries} from the other computers come here", { entries: entries(p.add) }) : "",
      p.both ? t("{entries} both hold are merged", { entries: entries(p.both) }) : "",
      p.send ? t("{entries} of this computer go to the others", { entries: entries(p.send) }) : "",
    ].filter(Boolean).join(" · ")}.`, ""));
    const review = status.review ? [group(t("Before this computer joins in"),
      `${t("This computer and the others both hold data.")} `
        + t("Joining adds to both sides and takes nothing out; this computer's data as it is now was backed up first (Settings › Backup)."),
      ...reviewRows, item(t("Nothing was merged yet"), t("Leave to keep this computer as it is."), h("div", { class: "as-btns" },
        button(t("Leave"), () => call("sync_leave")), button(t("Start syncing"), () => call("sync_pause", { paused: false }), "primary"))))] : [];
    // A clock more than two minutes off the server's: sync works (calls are signed with the server's time), the times
    // this computer gives its changes do not, and with two computers changing one thing the later one is told by them.
    const off = Math.round((status.clock || 0) / 60000);
    const skew = off > 0 ? t("This computer's clock is {n} min behind the server's: set it right", { n: Math.abs(off) })
      : t("This computer's clock is {n} min ahead of the server's: set it right", { n: Math.abs(off) });
    const clock = Math.abs(off) >= 2 ? ` · ${skew}` : "";
    // A folder's group has no server: what cannot be reached is the folder.
    const stateText = m.folder && status.state === "offline" ? t("The sync folder cannot be reached; changes wait here") : STATES[status.state] || status.state;
    const line = [status.last ? t("Last round {ago}", { ago: ago(status.last) }) : t("No round yet"), hostText(status.error)].filter(Boolean).join(" · ") + clock;
    const head = statePanel(LEVEL[status.state] || "off", stateText, line,
      button(t("Sync now"), () => call("sync_now")),
      button(status.paused ? t("Resume") : t("Pause"), () => call("sync_pause", { paused: !status.paused })));
    const heldRows = held.map((x) => item(t("{plugin}: {lose} of {have} items would go", { plugin: nameOf(x.plugin), lose: x.lose, have: x.have }),
      `${t("A change of \"{key}\" made on another computer takes most of it out.", { key: x.key })} `
        + t("Nothing was changed here; your data as it is now is backed up before it is let through."),
      h("div", { class: "as-btns" }, button(t("Let it through"), () => call("sync_held_decide", { name: x.name, keep: false })),
        button(t("Keep mine"), () => call("sync_held_decide", { name: x.name, keep: true }), "primary"))));
    const live = (devices.devices || []).filter((d) => !d.removed);
    const deviceRows = live.map((d) => {
      const me = d.id === devices.me;
      const date = new Date(d.joined).toLocaleDateString();
      const how = HOW[d.via] ? HOW[d.via](date) : `${d.via} ${date}`;
      // A folder does not say when a computer was last there, nor how far it has read.
      const behind = d.behind === 1 ? t("{n} change behind", { n: d.behind }) : t("{n} changes behind", { n: d.behind });
      const note = `${how}${d.seen ? ` · ${t("seen {ago}", { ago: ago(d.seen) })}` : ""}${d.behind ? ` · ${behind}` : ""}`;
      const rename = async () => {
        const next = await askText(t("Rename"), t("What your computers call this one."), d.name);
        if (next) await call("sync_device_rename", { device: d.id, name: next });
      };
      const remove = async () => {
        const sure = await ask([
          t("Remove {name}? It can no longer sync, and what your other computers write from now on is sealed with a key it does not have.", { name: d.name }),
          ...(m.folder ? [t("Everything in the folder is sealed again with that key, which takes a moment; if it can still reach the folder, it can still read what was there before.")] : []),
          m.folder ? t("What it already holds stays on it, unless you ask it to erase what it synced: it does so when it next reaches the folder (if it never does, it never erases).")
            : t("What it already holds stays on it, unless you ask it to erase what it synced: it does so when it next reaches the server (if it never does, it never erases)."),
        ].join(" "),
        [[t("Remove"), "primary", "remove"], [t("Remove, and erase it there"), "", "erase"], [t("Cancel"), "", false]]);
        if (sure) await call("sync_device_remove", { device: d.id, erase: sure === "erase" });
      };
      // This computer is that one, installed anew: what that one kept as its own becomes this one's.
      const replace = async () => {
        const sure = await ask([
          t("Is this computer {name}, set up again (Windows installed anew, a new disk)?", { name: d.name }),
          t("What {name} kept as its own (the numbers each computer counts for itself) becomes this computer's, added to its own, and {name} is removed from the group.", { name: d.name }),
          t("This computer's data is backed up first."),
        ].join(" "), [[t("Replace it"), "primary", true], [t("Cancel"), "", false]]);
        if (sure) await call("sync_forget", { device: d.id, adopt: true });
      };
      if (me) return withIcon(item(t("{name} (this computer)", { name: d.name }), note, button(t("Rename"), rename)), "pc");
      // Another computer's actions, rare all three, under one button.
      const more = h("button", { class: "btn small sync-more-btn", type: "button", "aria-haspopup": "menu", title: t("More"), "aria-label": t("More for {name}", { name: d.name }) }, "⋯");
      more.onclick = () => popMenu([menuItem(t("Rename…"), rename), menuItem(t("This computer replaces it…"), replace), menuItem(t("Remove…"), remove)],
        { anchor: more, align: "right", returnTo: more });
      return withIcon(item(d.name, note, more), "pc");
    });
    // What a computer that is no longer in the group kept as its own is still here, as history.
    const live_ids = new Set(live.map((d) => d.id));
    const goneRows = copies.filter((c) => !live_ids.has(c.device)).map((c) => withIcon(item(
      t("{name} (no longer in the group)", { name: c.name || names[c.device] || t("A computer") }),
      t("What it kept as its own is still shown on your computers: {plugins}.", { plugins: Object.keys(c.plugins || {}).map(nameOf).join(", ") }),
      button(t("Forget it everywhere…"), async () => {
        const sure = await ask(t("Forget what that computer kept as its own, on every computer? Your own data is not touched. This computer's data is backed up first."),
          [[t("Forget"), "primary", true], [t("Cancel"), "", false]]);
        if (sure) await call("sync_forget", { device: c.device, adopt: false });
      })), "pc"));
    const inviteRows = (devices.invites || []).map((i) => withIcon(item(t("Waiting: an invite"),
      t("Good until {date}; the first computer to join with its code uses it up.", { date: new Date(i.expires).toLocaleString() }),
      button(t("Cancel the code"), () => call("sync_invite_cancel", { id: i.id }))), "key"));
    const add = button(t("Add a computer…"), async () => {
      // With no server nothing uses an invite up, so one for a folder's group runs out in a day.
      const made = await call("sync_invite", { days: m.folder ? 1 : 7 }, false);
      if (!made) return;
      const date = new Date(made.expires).toLocaleString();
      await showCode(t("Invite code"), [
        m.folder ? t("On the other computer: Settings › Sync › Your folder › Join a group, the same folder, then type this code. It is good until {date}.", { date })
          : `${t("On the other computer: Settings › Sync, the same way it works as here › Join a group, then type this code.")} `
            + t("It is good until {date} and for one computer.", { date }),
        m.folder ? t("Or type the group's code there: it does not run out.") : m.login ? t("Or sign in there with your account: no code needed.") : "",
      ].filter(Boolean), made.code);
      draw();
    }, "primary");
    // A page changed here that another computer's change replaced: theirs stands until the user
    // puts this computer's back (engine/board.rs put_board_back).
    // `how`: both changed it, this computer had deleted the page, or the other one deleted it.
    const replaced = (r) => {
      const v = { page: r.page, by: r.by };
      if (r.how === "deleted_here") {
        return [t("The page \"{page}\" you deleted here was changed on {by}", v),
          t("Their change stands, so the page is back. Deleting it again goes to every computer."), t("Delete it again")];
      }
      if (r.how === "deleted_there") {
        return [t("The page \"{page}\" you changed here was deleted on {by}", v),
          t("Their change stands, so the page is gone here too. Yours is kept until you choose."), t("Put mine back")];
      }
      return [r.page ? t("The page \"{page}\" was changed on {by}", v) : t("The dashboard's settings were changed on {by}", v),
        t("You had changed it here too. Their change stands; yours is kept until you choose."), t("Put mine back")];
    };
    const boardReplaced = (status.boardReplaced || []).map((r) => {
      const [title, desc, back] = replaced(r);
      return item(title, desc, h("div", { class: "as-btns" }, button(t("Keep theirs"), () => call("sync_board_back", { key: r.key, back: false })),
        button(back, () => call("sync_board_back", { key: r.key, back: true }), "primary")));
    });
    // A change that would remove the comments of glyx.yml waits for the user (engine/board.rs).
    const boardHeld = status.boardHeld ? [item(t("A change to the dashboard waits"),
      t("From {name}: putting it in removes the comments in glyx.yml.", { name: status.boardHeld }),
      h("div", { class: "as-btns" }, button(t("Keep mine"), () => call("sync_board", { apply: false })),
        button(t("Apply"), () => call("sync_board", { apply: true }), "primary")))] : [];
    // A folder's group: a new code, when the one written down got out.
    const recode = m.folder ? button(t("New code…"), async () => {
      const sure = await ask(`${t("Give the group a new code? The old one stops working.")} `
        + t("Your other computers go on without typing anything; whoever has the old code can read what was synced before, and nothing from now on."),
        [[t("Make a new code"), "primary", true], [t("Cancel"), "", false]]);
      if (!sure) return;
      const code = await call("sync_new_code", undefined, false);
      if (!code) return;
      await showCode(t("The group's new code"), [
        t("Type this on a computer that joins from now on. The old code no longer works."),
        t("Glyx cannot show it again. Write it down, or keep it in a password manager, before you go on."),
      ], code, { retype: true });
      draw();
    }) : null;
    const leave = button(t("Leave the group…"), async () => {
      const sure = await ask(t("Stop syncing on this computer? Its data stays as it is; it forgets its sync keys, and joins again with an invite, your account or the recovery key."),
        [[t("Leave"), "primary", true], [t("Cancel"), "", false]]);
      if (sure) await out();
    });
    const [, icon, way] = WAYS.find(([id]) => id === (m.folder ? "folder" : m.server === PUBLIC_SERVER ? "glyx" : "server"));
    const site = (m.server || "?").replace(/^https?:\/\//, "");
    const where = m.folder ? t("{folder} · no server, no account", { folder: m.folder })
      : m.login ? t("{server} · signed in as {login}", { login: m.login, server: site }) : t("{server} · no account", { server: site });
    const change = button(t("Change it…"), async () => {
      const sure = await ask([
        t("A group works one way. To change it, this computer leaves the group, and you set sync up again: start a new group the other way, then have your other computers join it."),
        t("Your data stays on every computer as it is."),
      ].join(" "), [[t("Leave and choose again"), "primary", true], [t("Cancel"), "", false]]);
      if (sure) await out();
    });
    // How many things are not on every computer, without asking for each widget's parts.
    const cols = columns(devices);
    const few = spaces ? apart(rowsOf({ cols, plugins, spaces, collections: assignedParts(spaces), nameOf })) : 0;
    const what = !spaces ? t("The group cannot be reached now.") : !few ? t("Everything syncs, on every computer.")
      : few === 1 ? t("Customized: {n} thing is not on every computer.", { n: few }) : t("Customized: {n} things are not on every computer.", { n: few });
    const old = Object.fromEntries(Object.entries(keys || {}).filter(([, list]) => list?.length));
    const waits = [...replaceRows, ...joinedRows, ...heldRows, ...boardHeld, ...boardReplaced, ...(away || []).filter((o) => !o.kept).map(outsideRow)];
    const machines = group(t("Computers"), hostText(devices.error) || (m.folder
      ? t("A computer you remove reads nothing new, but can still open the older data if it can reach the folder.") : t("A computer you remove is cut off at once.")),
    ...deviceRows, ...inviteRows, ...goneRows,
    ...(recode ? [withIcon(item(t("Group's code"), t("If the code got out, give the group a new one. Every computer stays in."), recode), "key")] : []));
    return [
      ...review,
      head,
      ...(waits.length ? [group(t("Waiting for you"), null, ...waits)] : []),
      group(t("The way it works"), null, withIcon(item(way, where, change), icon)),
      headed(machines, add),
      group(t("Data"), null, linkRow(t("Manage synced data"), what, () => show("data"), "data")),
      ...(lostRows.length ? [group(t("Replaced by a later change"),
        t("The same thing was changed on two computers before they met: the later change stands, and the other is kept here for 30 days. Put back, it stands on every computer."),
        ...lostRows)] : []),
      group(t("More"), null,
        ...(m.login && !m.folder ? [item(t("Account"), t("Password, second step at sign-in, email."),
          h("button", { class: "btn small", "data-view": "account", onclick: () => show("account") }, t("Open")))] : []),
        ...(devices.history > 0 && Object.keys(old).length ? [item(t("Earlier versions of each thing"), t("The server keeps them for {n} days.", { n: devices.history }),
          button(t("Look…"), () => versionsDialog(env, old, names, nameOf, draw)))] : []),
        item(t("Activity"), t("What was sent and received."), h("button", { class: "btn small", "data-view": "activity", onclick: () => show("activity") }, t("Open the log"))),
        item(t("Stop syncing on this computer"), t("Your data stays here. The other computers go on."), leave)),
      footLink(t("Need older data back, or worried about a broken disk?"), t("Open Backup"), () => go("backups")),
    ];
  }

  async function draw() {
    let status;
    try {
      status = await env.invoke("sync_status");
    } catch (e) {
      root.replaceChildren(h("div", { class: "as-row as-empty" }, e?.message || String(e)));
      return;
    }
    noteSyncStatus(status);
    await render(status);
  }
  async function render(status) {
    last = status;
    if (!status.member && view !== "data") view = "";
    const groups = !status.member ? (view ? await data(null, await env.invoke("sync_plugins").catch(() => [])) : setup.view(status))
      : view === "account" ? await accountPage() : view === "activity" ? await activity(status) : await on(status);
    root.replaceChildren(...groups);
  }
  draw();
  return [root];
}

/** The collections given computers of their own, as sync_collections says them: all that counting what is apart needs. */
const assignedParts = (spaces) => Object.fromEntries(Object.entries(spaces.collections || {})
  .map(([plugin, cols]) => [plugin, Object.keys(cols).map((collection) => ({ collection, synced: true }))]));
