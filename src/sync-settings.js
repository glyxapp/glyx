// Settings › Sync (docs/sync.md §10): starting or joining a group, the computers in it, the
// invites that wait, which plugins this computer syncs, and the changes held back for the user.
// The host does the work (sync_cmd.rs); a passphrase or a code typed here goes to it and is
// kept nowhere in the page.

import { ask, modal } from "./dialog.js";
import { h } from "./dom.js";
import { menuItem, popMenu } from "./context-menu.js";
import { text } from "./text.js";
import { showCode } from "./sync-codes.js";
import { spacesPart, OFF_NOTE } from "./sync-spaces.js";
import { accountRows, askForm, codeStep } from "./sync-account.js";
import { lookNode } from "./sync-look.js";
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
  outdated: t("Not taken (written with a key from before a computer was removed); this computer's sent in its place:"),
  device: t("A computer joined"), rotated: t("The group's key was changed, after a computer was removed on the web"),
  restored: t("Brought back an earlier version of"),
  unfit: t("Not put in this dashboard (with it, glyx.yml would not be valid here, or could not be written); this computer's waits:"),
  adopted: t("Took over what a computer that was replaced kept as its own"), forgotten: t("Let go of what a computer that is gone kept as its own"),
};

/**
 * Setting sync up is one choice, then one short form: whether this computer starts the group or
 * joins one (STEPS); in the form, where the computers meet (WAYS), Glyx's own server unless
 * another is picked. Each is [id, label, note].
 */
const STEPS = [
  ["start", t("Start a new group"), t("This is your first computer: it makes the group.")],
  ["join", t("Join a group"), t("Another of your computers already syncs.")],
];
/** Glyx's own glyx-sync, open to anyone (docs/guides/self-host-sync-server.md runs another). */
const PUBLIC_SERVER = "https://sync.glyx.org";
const WAYS = [
  ["glyx", t("Glyx's server"), t("sync.glyx.org, free. It only ever holds sealed data.")],
  ["server", t("Another server"), t("A glyx-sync server you run or trust.")],
  ["folder", t("A folder"), t("A folder OneDrive, Dropbox or Syncthing carries, a network drive, WebDAV or S3. No server and no account.")],
];
/** On a server, how this computer starts (with an account or none) or joins (the account, or a code). */
// No account comes first and is chosen until the user picks one: the login fields show only then.

const USING = {
  start: [["none", t("No account"), t("Your other computers join with an invite made here. The recovery key shown next is the group's only way back in.")],
    ["account", t("With an account"),
      t("Sign in on each computer; nothing to carry between them. The password never leaves this computer: only a key made from it does.")]],
  join: [["code", t("With an invite code"), t("An invite code made on a computer that syncs (Computers › Add a computer), good for 7 days, or your recovery key.")],
    ["account", t("With my account"), t("Sign in with the account your other computer uses: no code needed.")]],
};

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

const field = (label, props = {}) => {
  const input = h("input", { class: "f-input", type: "text", autocomplete: "off", spellcheck: "false", "aria-label": label, ...props });
  return input;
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
      const input = field(title, { value, maxlength: "80" });
      body.append(h("form", { class: "pin-form", onsubmit: (e) => (e.preventDefault(), finish(input.value.trim() || null)) },
        h("p", { class: "m-text" }, message), input,
        h("div", { class: "d-actions" }, h("button", { class: "btn", type: "button", onclick: () => finish(null) }, t("Cancel")),
          h("button", { class: "btn primary", type: "submit" }, t("OK")))));
      setTimeout(() => input.select());
    }, () => finish(null));
  });
}

/**
 * The earlier versions the server keeps of what a widget syncs: pick one of its keys, look at
 * what it held, bring it back. `names`: the computers by id, to say who wrote a version.
 */
function versionsDialog(env, plugin, keys, names, done) {
  modal(t("Earlier versions: {plugin}", { plugin }), (body, shut) => {
    const pick = h("select", { class: "f-input", "aria-label": t("What to look at") }, ...keys.map((k) => h("option", { value: k }, k)));
    const list = h("div", { class: "sync-versions" });
    const load = async () => {
      list.replaceChildren(h("div", { class: "as-row as-empty" }, t("Loading…")));
      let all;
      try {
        all = await env.invoke("sync_versions", { plugin, key: pick.value });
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
          const r = await env.invoke("sync_version", { plugin, key: pick.value, seq: v.seq }).catch((e) => ({ text: e?.message || String(e) }));
          seen.replaceChildren(lookNode(r));
        };
        const back = h("button", { class: "btn small primary" }, t("Bring back"));
        back.onclick = async () => {
          back.disabled = true;
          try {
            const did = await env.invoke("sync_restore", { plugin, key: pick.value, seq: v.seq });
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
    body.append(h("p", { class: "m-text" }, `${t("A list, a notebook or a table gets back the entries it had then and loses none it has now.")} `
      + t("A single value (a text, a number) is put back as it was; the one it replaces is kept under Replaced by a later change.")), pick, list);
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
 * @param {{ env: { invoke: Function, notify(m: string): void }, group: Function, item: Function }} ctx
 */
export function syncPage(ctx) {
  const { env, group, item } = ctx;
  const root = h("div", { class: "sync-page" }, h("div", { class: "as-row as-empty" }, t("Loading…")));
  /** While sync is off: whether this computer starts or joins (STEPS), null until chosen; where the computers meet (WAYS), and with what (USING). */
  let step = null;
  // Glyx's own server unless another was used last time.
  const saved = localStorage.getItem("glyx-sync-server") || "";
  let way = saved && saved !== PUBLIC_SERVER ? "server" : "glyx";
  const using = { start: "none", join: "code" };
  /** The fields of the setup forms, made once, so what is typed stays while the choices change. */
  const kept = {};
  const keep = (key, make) => (kept[key] ??= make());
  /** The status last drawn: the choices above draw the page again from it, with nothing fetched. */
  let last = null;
  /** Whether More (what syncs, the account, spaces, activity, leaving) is open: kept across a redraw. */
  let moreOpen = false;
  const said = (e) => env.notify(e?.message || String(e));
  /**
   * Once this computer is in a group: what was typed to come in is in no field of the page any
   * more (an invite code, the recovery key, the group's code, a password, a storage's secret
   * key), and the forms start over. The fields are kept across redraws, and Leave… showed the
   * join form again with the recovery key in it, in clear.
   */
  const forget = () => {
    for (const k of ["code", "groupCode", "password"]) if (kept[k]) kept[k].value = "";
    if (kept.s3) kept.s3.secret_key.value = "";
    if (kept.dav) kept.dav.password.value = "";
    step = null;
  };
  const IN = new Set(["sync_join", "sync_start"]);
  const call = async (cmd, args, after = true) => {
    try {
      const out = await env.invoke(cmd, args);
      if (IN.has(cmd)) forget();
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

  /** Large choices, one per option, the chosen one marked: `attr` names the data attribute that holds its id. */
  const choices = (label, list, value, attr, pick) => h("div", { class: "sync-choices", role: "radiogroup", "aria-label": label },
    ...list.map(([id, name, note]) => h("button", {
      class: "sync-choice", type: "button", role: "radio", "aria-checked": String(id === value), [`data-${attr}`]: id,
      onclick: () => pick(id),
    }, h("span", { class: "sync-choice-name" }, name), h("span", { class: "sync-choice-desc" }, note))));
  /** A small segmented choice; the chosen option's note goes under the row's name. */
  const seg = (label, list, value, pick, attr = "using") => h("div", { class: "f-seg", role: "radiogroup", "aria-label": label },
    ...list.map(([id, name]) => h("button", { type: "button", role: "radio", "aria-checked": String(id === value), [`data-${attr}`]: id, onclick: () => pick(id) }, name)));
  /** The note of the option chosen in `list`. */
  const noteOf = (list, id) => list.find(([k]) => k === id)?.[2] || "";
  /** The form's last row: what happens, then the one button that does it. */
  const go = (note, action) => h("div", { class: "as-row sync-go" }, h("div", { class: "as-desc" }, note), action);
  const redraw = () => last && render(last);

  /**
   * Off: one choice (start or join), then only the short form it leads to, with one button.
   * Where defaults to Glyx's server, so starting is one click; another place is picked in the form.
   */
  function off(status) {
    const why = status.state === "off" ? t("Your data is on this computer only.") : (hostText(status.error) || STATES[status.state] || "");
    const intro = t("Off. {why} Your data is sealed on this computer before it leaves, so whatever carries it cannot read it.", { why });
    const head = group(t("Set up sync"), intro, h("div", { class: "as-row sync-pick" },
      choices(t("This computer"), STEPS, step, "step", (id) => ((step = id), redraw()))));
    if (!step) return [head];
    // The name is the computer's own (sync_cmd.rs name_or_host); Computers › Rename changes it.
    const name = status.host || "";
    const whereNote = h("div", { class: "as-desc" }, noteOf(WAYS, way),
      ...(way === "server" && step === "start"
        ? [h("span", { class: "as-links" }, h("button", { type: "button", class: "link", onclick: () => env.invoke("sync_guide_open").catch(said) }, t("How to run your own")))] : []));
    const whereRow = item(t("Where"), whereNote, seg(t("Where"), WAYS, way, (id) => ((way = id), redraw()), "way"));
    return [head, group(null, null, whereRow, ...(way === "folder" ? inFolder(name) : onServer(name)))];
  }

  const serverField = () => keep("server", () => field(t("Server address"), { placeholder: "https://sync.example.com", value: saved !== PUBLIC_SERVER ? saved : "" }));
  /** The server's address, kept for next time, and this computer's name. */
  const onTheServer = (server, name) => {
    const address = way === "glyx" ? PUBLIC_SERVER : server.value.trim();
    localStorage.setItem("glyx-sync-server", address);
    return { server: address, name };
  };

  /** On a server: started with an account or none; joined with the account, or an invite code or the recovery key. */
  function onServer(name) {
    const server = serverField();
    const login = keep("login", () => field(t("Login"), { placeholder: "you@example.com" }));
    const password = keep("password", () => field(t("Password"), { type: "password" }));
    const create = keep("create", () => h("input", { type: "checkbox", class: "f-switch", "aria-label": t("This is a new account") }));
    const code = keep("code", () => field(t("Invite code or recovery key"), { placeholder: "K7QF-M9XW-3HT8-X" }));
    // The account's second step: a code field that shows once the server asks for one.
    const second = codeStep(item);
    const signed = async (cmd, args) => {
      try {
        const out = (await env.invoke(cmd, { ...args, second: second.value() })) ?? true;
        if (IN.has(cmd)) forget();
        return out;
      } catch (e) {
        if (!second.ask(e)) said(e);
        return null;
      }
    };
    const how = using[step];
    const howLabel = step === "start" ? t("Account") : t("Join with");
    const howRow = item(howLabel, noteOf(USING[step], how), seg(howLabel, USING[step], how, (id) => ((using[step] = id), redraw())));
    const serverRows = way === "server"
      ? [item(t("Server"), step === "start" ? t("Its address.") : t("The same server the other computer syncs with."), server)] : [];
    const accountRows = [item(t("Login"), null, login), item(t("Password"), step === "start" ? t("At least 8 characters.") : null, password), second.row];
    const keyNext = t("A recovery key is shown next: write it down.");

    if (step === "start" && how === "account") {
      const start = button(t("Start syncing"), async () => {
        const key = await signed("sync_start", { ...onTheServer(server, name), login: login.value.trim() || null, password: password.value || null, signup: create.checked });
        // Kept while the server asks for the code, as for Sign in.
        if (!key) return;
        password.value = "";
        await showCode(t("Your recovery key"), [
          t("This is the one way back in when every computer is lost or the password is forgotten. Glyx cannot show it again and nobody can make another."),
          t("Write it down, or keep it in a password manager, before you go on."),
        ], key, { retype: true });
        draw();
      }, "primary");
      return [...serverRows, howRow, ...accountRows,
        item(t("This is a new account"), t("Turn on to make the account on that server now. Leave it off for one you made on the server's web page."), create),
        go(keyNext, start)];
    }
    if (step === "start") {
      const alone = button(t("Start syncing"), async () => {
        const key = await call("sync_start", { ...onTheServer(server, name), login: null, password: null, signup: false }, false);
        if (!key) return;
        await showCode(t("Your recovery key"), [t("With no account, this key is the root of your group. Keep it somewhere safe and off this computer.")], key, { retype: true });
        draw();
      }, "primary");
      return [...serverRows, howRow, go(keyNext, alone)];
    }
    const joined = t("Brings its data here, and this computer's there: nothing of either is taken out.");
    if (how === "account") {
      const signIn = button(t("Sign in"), async () => {
        // Kept while the server asks for the code: typed once, with it.
        if (await signed("sync_join", { ...onTheServer(server, name), how: "login", code: login.value.trim(), password: password.value })) {
          password.value = "";
          draw();
        }
      }, "primary");
      return [...serverRows, howRow, ...accountRows, go(joined, signIn)];
    }
    const join = button(t("Join"), () => {
      // An invite is 13 characters and a check, a recovery key 26: told apart by length.
      const typed = code.value.replace(/[\s-]/g, "");
      return call("sync_join", { ...onTheServer(server, name), how: typed.length > 16 ? "recovery" : "invite", code: code.value.trim() });
    }, "primary");
    return [...serverRows, howRow, item(t("Code"), null, code), go(joined, join)];
  }

  /** In a folder (or a WebDAV share, or an S3 bucket): no server, so no address, no login. */
  function inFolder(name) {
    const folder = keep("folder", () => field(t("Folder"), { placeholder: "C:\\Users\\you\\OneDrive\\Glyx sync", value: localStorage.getItem("glyx-sync-folder") || "" }));
    // Or a WebDAV share (Nextcloud, a NAS) or an S3 bucket (MinIO, R2, B2, Amazon): the same group,
    // kept there instead of in a folder of this computer's.
    const kind = keep("kind", () => h("select", { class: "f-input", "aria-label": t("Kept in") },
      h("option", { value: "folder" }, t("A folder")),
      h("option", { value: "webdav" }, t("A WebDAV share")),
      h("option", { value: "s3" }, t("An S3 bucket"))));
    const dav = keep("dav", () => ({ url: field(t("Address"), { placeholder: "https://cloud.example.com/remote.php/dav/files/you/Glyx%20sync/" }),
      user: field(t("User"), {}), password: field(t("Password"), { type: "password" }) }));
    const s3 = keep("s3", () => ({ endpoint: field(t("Endpoint"), { placeholder: "https://s3.eu-central-1.amazonaws.com" }),
      region: field(t("Region"), { placeholder: "us-east-1" }), bucket: field(t("Bucket"), {}),
      prefix: field(t("Folder in it"), { placeholder: "glyx/" }), access_key: field(t("Access key"), {}),
      secret_key: field(t("Secret key"), { type: "password" }) }));
    const code = keep("groupCode", () => field(t("Group's code or invite code"), { placeholder: t("The group's code, or an invite") }));
    const pick = button(t("Choose…"), async () => {
      const dir = await env.invoke("storage_pick_folder").catch(() => null);
      if (dir) folder.value = dir;
    });
    // The rows of the kind of place chosen, the others hidden.
    const rows = {
      folder: [item(t("Folder"), step === "start" ? t("An empty folder. Your other computers then use the same folder, as it arrives on them.")
        : t("The same folder the other computer syncs in, as it is on this computer (its path may differ)."), h("div", { class: "as-btns" }, folder, pick))],
      webdav: [item(t("Address"), t("The WebDAV address of an empty folder (Nextcloud: Files › Settings › WebDAV, then a folder of yours)."), dav.url),
        item(t("User"), "", dav.user), item(t("Password"), t("An app password, where the service has them."), dav.password)],
      s3: [item(t("Endpoint"), t("The S3 address of the service, without the bucket."), s3.endpoint), item(t("Region"), "", s3.region),
        item(t("Bucket"), "", s3.bucket), item(t("Folder in it"), t("Optional: where in the bucket the group's files go."), s3.prefix),
        item(t("Access key"), "", s3.access_key), item(t("Secret key"), "", s3.secret_key)],
    };
    const placeRows = Object.entries(rows).flatMap(([k, list]) => list.map((r) => ((r.dataset.place = k), r)));
    const show = () => placeRows.forEach((r) => (r.hidden = r.dataset.place !== kind.value));
    kind.onchange = show;
    show();
    const there = () => {
      localStorage.setItem("glyx-sync-folder", folder.value.trim());
      const val = (o) => Object.fromEntries(Object.entries(o).map(([k, f]) => [k, f.value.trim()]));
      const place = kind.value === "webdav" ? { kind: "webdav", ...val(dav) } : kind.value === "s3" ? { kind: "s3", ...val(s3) } : null;
      return { folder: place ? "" : folder.value.trim(), name, ...(place ? { place } : {}) };
    };
    const kindRow = item(t("Kept in"), null, kind);
    if (step === "start") {
      const start = button(t("Start syncing"), async () => {
        const key = await call("sync_start", there(), false);
        if (!key) return;
        await showCode(t("Your group's code"), [
          `${t("Type this on each of your other computers to bring it into the group (Settings › Sync › Join a group › A folder, the same folder).")} `
            + t("It is also the one way back in when every computer is lost."),
          t("Glyx cannot show it again. Write it down, or keep it in a password manager, before you go on."),
        ], key, { retype: true });
        draw();
      }, "primary");
      return [kindRow, ...placeRows,
        go(t("Starts a group there. The group's code shown next is what your other computers type to come in."), start)];
    }
    const join = button(t("Join"), () => {
      // An invite is 13 characters and a check, the group's code 26: told apart by length.
      const typed = code.value.replace(/[\s-]/g, "");
      return call("sync_join", { ...there(), how: typed.length > 16 ? "recovery" : "invite", code: code.value.trim() });
    }, "primary");
    return [kindRow, ...placeRows,
      item(t("Code"), t("The group's code, or an invite code made on a computer that syncs."), code),
      go(t("Brings its data here, and this computer's there: nothing of either is taken out."), join)];
  }

  /** On: the state, the computers, what this one syncs, what waits. */
  async function on(status) {
    const m = status.member || {};
    const [devices, plugins, held, log, lost, copies, keys, account] = await Promise.all([
      env.invoke("sync_devices").catch((e) => ({ error: e?.message || String(e), devices: [], invites: [] })),
      env.invoke("sync_plugins").catch(() => []),
      env.invoke("sync_held").catch(() => []),
      env.invoke("sync_log").catch(() => ({ entries: [], file: "" })),
      env.invoke("sync_lost").catch(() => []),
      env.invoke("sync_copies").catch(() => []),
      env.invoke("sync_keys").catch(() => ({})),
      // The account's second step and email (sync-account.js); a server from before them has none.
      m.login && !m.folder ? env.invoke("sync_account").catch(() => null) : null,
    ]);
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
    const joined = [...(replaceRows.length ? [group(t("The same PC?"), null, ...replaceRows)] : []),
      ...(joinedRows.length ? [group(t("New in your group"), null, ...joinedRows)] : [])];
    // Two computers changed the same thing: the later one stands, the other is kept a month.
    const lostRows = lost.map((x) => item(`${x.plugin}: ${x.label ? text(x.label) : x.key}`,
      x.mine ? t("This computer's, replaced {ago}: {text}", { ago: ago(x.at), text: x.text })
        : t("Another computer's, replaced {ago}: {text}", { ago: ago(x.at), text: x.text }),
      h("div", { class: "as-btns" }, button(t("Forget"), () => call("sync_lost_decide", { plugin: x.plugin, key: x.key, restore: false })),
        button(t("Put it back"), () => call("sync_lost_decide", { plugin: x.plugin, key: x.key, restore: true })))));
    // This computer and the group both hold data: what joining adds, shown before it is done.
    const reviewRows = (status.review || []).map((p) => item(p.plugin, `${[
      p.add ? t("{entries} from the other computers come here", { entries: entries(p.add) }) : "",
      p.both ? t("{entries} both hold are merged", { entries: entries(p.both) }) : "",
      p.send ? t("{entries} of this computer go to the others", { entries: entries(p.send) }) : "",
    ].filter(Boolean).join(" · ")}.`, ""));
    const review = status.review ? [group(t("Before this computer joins in"),
      `${t("This computer and the others both hold data.")} `
        + t("Joining adds to both sides and takes nothing out; this computer's data as it is now was backed up first (Data & backups)."),
      ...reviewRows, item(t("Nothing was merged yet"), t("Leave to keep this computer as it is."), h("div", { class: "as-btns" },
        button(t("Leave"), () => call("sync_leave")), button(t("Start syncing"), () => call("sync_pause", { paused: false }), "primary"))))] : [];
    const told = (e) => {
      const did = DID[e.what] || e.what;
      const what = e.plugin === "@config" ? t("{did} the dashboard", { did }) : e.plugin ? `${did} ${e.plugin} “${e.key}”` : e.key ? `${did}: ${e.key}` : did;
      return `${what}${e.by ? ` · ${e.by}` : ""}`;
    };
    const logRows = (log.entries || []).slice(0, 40).map((e) => h("div", { class: "as-row sync-log" },
      h("span", { class: "sync-log-t" }, new Date(e.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })),
      h("span", { class: "sync-log-w" }, told(e))));
    const password = m.login ? [item(t("Password"), t("Changed here, it is changed for every computer that signs in."), button(t("Change…"), async () => {
      if (await changePassword(env)) env.notify(t("The password is changed."));
    })), ...accountRows({ env, item, button }, account, draw)] : [];
    // A clock more than two minutes off the server's: sync works (calls are signed with the server's time), the times
    // this computer gives its changes do not, and with two computers changing one thing the later one is told by them.
    const off = Math.round((status.clock || 0) / 60000);
    const skew = off > 0 ? t("This computer's clock is {n} min behind the server's: set it right", { n: Math.abs(off) })
      : t("This computer's clock is {n} min ahead of the server's: set it right", { n: Math.abs(off) });
    const clock = Math.abs(off) >= 2 ? ` · ${skew}` : "";
    // A folder's group has no server: what cannot be reached is the folder.
    const stateText = m.folder && status.state === "offline" ? t("The sync folder cannot be reached; changes wait here") : STATES[status.state] || status.state;
    const line = `${stateText}${status.last ? ` · ${t("last round {ago}", { ago: ago(status.last) })}` : ""}${status.error ? ` · ${hostText(status.error)}` : ""}${clock}`;
    const room = devices.used != null
      ? ` ${t("{kb} KB of {mb} MB on the server.", { kb: Math.ceil(devices.used / 1024), mb: Math.round(devices.quota / 1048576) })}` : "";
    const where = m.folder ? t("Through the folder {folder}, with no server.", { folder: m.folder })
      : m.login ? t("Signed in as {login} on {server}.", { login: m.login, server: m.server || "?" }) : t("No account on {server}.", { server: m.server || "?" });
    const head = group(t("Sync"), where,
      item(line, `${t("{pushed} sent and {pulled} received since Glyx started.", { pushed: status.pushed || 0, pulled: status.pulled || 0 })}${room}`,
        h("div", { class: "as-btns" }, button(t("Sync now"), () => call("sync_now")),
          button(status.paused ? t("Resume") : t("Pause"), () => call("sync_pause", { paused: !status.paused })))));
    const check = item(t("Compare"), m.folder ? t("Looks, entry by entry, whether this computer and the folder hold the same. Nothing is changed.")
      : t("Looks, entry by entry, whether this computer and the server hold the same. Nothing is changed."), button(t("Check"), async () => {
          // What a round would do now, with nothing done: all the same means the two sides hold the same.
          const found = await call("sync_check", {}, false);
          if (!found) return;
          const sum = (f) => found.reduce((a, p) => a + (p[f] || 0), 0);
          const rows = found.filter((p) => p.add || p.both || p.send).map((p) => `${p.plugin}: ${[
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
    const heldRows = held.map((x) => item(t("{plugin}: {lose} of {have} items would go", { plugin: x.plugin, lose: x.lose, have: x.have }),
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
      if (me) return item(t("{name} (this computer)", { name: d.name }), note, button(t("Rename"), rename));
      // Another computer's actions, rare all three, under one button.
      const more = h("button", { class: "btn small sync-more-btn", type: "button", "aria-haspopup": "menu", title: t("More"), "aria-label": t("More for {name}", { name: d.name }) }, "⋯");
      more.onclick = () => popMenu([menuItem(t("Rename…"), rename), menuItem(t("This computer replaces it…"), replace), menuItem(t("Remove…"), remove)],
        { anchor: more, align: "right", returnTo: more });
      return item(d.name, note, more);
    });
    // What a computer that is no longer in the group kept as its own is still here, as history.
    const live_ids = new Set(live.map((d) => d.id));
    const goneRows = copies.filter((c) => !live_ids.has(c.device)).map((c) => item(
      t("{name} (no longer in the group)", { name: c.name || names[c.device] || t("A computer") }),
      t("What it kept as its own is still shown on your computers: {plugins}.", { plugins: Object.keys(c.plugins || {}).join(", ") }),
      button(t("Forget it everywhere…"), async () => {
        const sure = await ask(t("Forget what that computer kept as its own, on every computer? Your own data is not touched. This computer's data is backed up first."),
          [[t("Forget"), "primary", true], [t("Cancel"), "", false]]);
        if (sure) await call("sync_forget", { device: c.device, adopt: false });
      })));
    const inviteRows = (devices.invites || []).map((i) => item(t("Waiting: an invite"),
      t("Good until {date}; the first computer to join with its code uses it up.", { date: new Date(i.expires).toLocaleString() }),
      button(t("Cancel"), () => call("sync_invite_cancel", { id: i.id }))));
    const add = button(t("Add a computer…"), async () => {
      // With no server nothing uses an invite up, so one for a folder's group runs out in a day.
      const made = await call("sync_invite", { days: m.folder ? 1 : 7 }, false);
      if (!made) return;
      const date = new Date(made.expires).toLocaleString();
      await showCode(t("Invite code"), [
        m.folder ? t("On the other computer: Settings › Sync › Join a group › A folder, the same folder, then type this code. It is good until {date}.", { date })
          : `${t("On the other computer: Settings › Sync › Join a group, the same server, then type this code.")} `
            + t("It is good until {date} and for one computer.", { date }),
        m.folder ? t("Or type the group's code there: it does not run out.") : m.login ? t("Or sign in there with your account: no code needed.") : "",
      ].filter(Boolean), made.code);
      draw();
    }, "primary");
    const spaces = await spacesPart({ env, call, item, group, button, draw }, devices, plugins);
    const pluginRows = plugins.flatMap((p) => {
      // Where its data goes is its space (sync-spaces.js); one this computer turned off before
      // keeps that, said with the way back (docs/profiles.md §6.6).
      const again = p.synced ? "" : button(t("Sync it here again"), () => call("sync_plugin", { plugin: p.plugin, synced: true }));
      const labels = (list) => (list || []).map((l) => text(l)).join(", ");
      const shared = labels(p.shared);
      // Each computer's own, which the others get to read: counted on this computer, not merged.
      const each = labels(p.each) ? ` ${t("Each computer's own, shown on the others: {list}.", { list: labels(p.each) })}` : "";
      const here = labels(p.here) ? ` ${t("Stays on each computer: {list}.", { list: labels(p.here) })}` : "";
      const first = shared ? t("Synced: {list}.", { list: shared }) : each ? "" : t("Nothing of it is shared.");
      // Earlier versions, where the server keeps them and this computer syncs something of it.
      const mine = keys[p.plugin] || [];
      const earlier = devices.history > 0 && mine.length ? button(t("Earlier versions…"), () => versionsDialog(env, p.plugin, mine, names, draw)) : "";
      // Its space, and its collections chosen one by one (sync-spaces.js).
      const { picker, rows } = shared ? spaces.rows(p) : { picker: "", rows: [] };
      const off = p.synced || !(shared || each) ? "" : ` ${OFF_NOTE()}`;
      return [item(p.plugin, `${first}${each}${here}${off}`.trim(), h("div", { class: "as-btns" }, earlier, shared || each ? again : "", picker)), ...rows];
    });
    // The dashboard always syncs (docs/profiles.md §6.5): said, with nothing to turn off.
    const boardRow = item(t("Dashboard"), [
      t("Always synced, page by page: each computer's pages are a profile of their own, chosen in the title bar."),
      t("The window, the tray and pills, the moments, and a page written with sync: false stay this computer's own."),
    ].join(" "), "");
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
    const leave = button(t("Leave…"), async () => {
      const sure = await ask(t("Stop syncing on this computer? Its data stays as it is; it forgets its sync keys, and joins again with an invite, your account or the recovery key."),
        [[t("Leave"), "primary", true], [t("Cancel"), "", false]]);
      if (sure) await call("sync_leave");
    });
    const another = m.folder ? t("An invite code, good for a day; or the group's code.") : t("An invite code, good for 7 days.");
    const activity = t("What sync did on this computer, the latest first: names of widgets and of what they keep, never the data itself.");
    // What is seldom needed, folded: where each widget's data goes (every computer unless a space says otherwise) and what of the
    // dashboard does, the account, spaces, a check, the log, leaving.
    const more = h("details", { class: "as-more sync-more", ontoggle: (e) => (moreOpen = e.currentTarget.open) }, h("summary", {}, t("More")),
      group(t("Where each widget's data goes"),
        t("Every computer of the group, a space of some of them, or only this computer. A computer outside a space neither gets nor can open what is in it."),
        boardRow, ...(pluginRows.length ? pluginRows : [h("div", { class: "as-row as-empty" }, t("No widget keeps data yet."))])),
      ...(password.length ? [group(t("Account"), null, ...password)] : []),
      ...(spaces.group ? [spaces.group] : []),
      group(t("Activity"), `${activity}${log.file ? ` ${t("All of it is in {file}", { file: log.file })}` : ""}`,
        check, ...(logRows.length ? logRows : [h("div", { class: "as-row as-empty" }, t("Nothing yet."))])),
      group(t("Leave"), null, item(t("Stop syncing here"), t("The other computers go on."), leave)));
    more.open = moreOpen;
    return [
      ...joined,
      ...review,
      head,
      ...(heldRows.length ? [group(t("Held for you"), t("Changes Glyx did not apply because they would take much of your data out."), ...heldRows)] : []),
      group(t("Computers"), hostText(devices.error) || t("Every computer that syncs with this one. A computer you remove is cut off at once."),
        ...deviceRows, ...goneRows, ...inviteRows, item(t("Another computer"), another, add),
        ...(recode ? [item(t("Group's code"), t("If the code got out, give the group a new one. Every computer stays in."), recode)] : [])),
      ...(spaces.outside ? [spaces.outside] : []),
      // A change to the dashboard that waits for the user stays in sight.
      ...(boardHeld.length || boardReplaced.length ? [group(t("Dashboard"), null, ...boardHeld, ...boardReplaced)] : []),
      ...(lostRows.length ? [group(t("Replaced by a later change"),
        t("The same thing was changed on two computers before they met: the later change stands, and the other is kept here for 30 days. Put back, it stands on every computer."),
        ...lostRows)] : []),
      more,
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
    const groups = status.member ? await on(status) : off(status);
    // A preview in 1.0 (docs/sync.md §16): said once, above the rest.
    const preview = h("p", { class: "sync-preview" }, h("span", { class: "as-badge" }, t("Preview")),
      t("Sync is new in this version. Your data stays on each computer and is backed up before sync changes it, but keep your own backups too, and tell us what goes wrong."));
    root.replaceChildren(preview, ...groups);
  }
  draw();
  return [root];
}
