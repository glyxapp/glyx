// Settings › Sync while it is off (docs/sync.md §10): the three ways it can work, side by side
// with what tells them apart, then what this computer does (starts a group, or joins one) with
// only the fields that way needs, and one button. What is typed goes to the host (sync_cmd.rs)
// and is kept nowhere else.

import { h } from "./dom.js";
import { hostText, t } from "./i18n.js";
import { lineIcon, statePanel } from "./settings-parts.js";
import { codeStep } from "./sync-account.js";
import { showCode } from "./sync-codes.js";
import { ticksOf } from "./sync-data.js";

const STEPS = [["start", t("Start a new group")], ["join", t("Join a group")]];
/** Glyx's own glyx-sync, open to anyone (docs/guides/self-host-sync-server.md runs another). */
export const PUBLIC_SERVER = "https://sync.glyx.org";
/** [id, icon, name, a line, where it is kept, whether it needs an account, how fast, how a computer is added]. */
export const WAYS = [
  ["glyx", "cloud", t("Glyx's server"), t("Works at once, nothing to install."), t("sync.glyx.org, free"), t("Optional"), t("A few seconds"), t("An invite good for 7 days, or the account")],
  ["server", "server", t("Your own server"), t("You run it and you keep it."),
    t("A glyx-sync server you run or trust"), t("Optional"), t("A few seconds"), t("An invite good for 7 days, or the account")],
  ["folder", "folder", t("Your folder"), t("No server at all."),
    t("OneDrive, a network drive, WebDAV, S3"), t("Not needed"), t("Slower, as the folder is"), t("The group's code, or an invite good for a day")],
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

const field = (label, props = {}) => {
  const input = h("input", { class: "f-input", type: "text", autocomplete: "off", spellcheck: "false", "aria-label": label, ...props });
  return input;
};

/**
 * The setup, its choices and fields kept while Settings' page is drawn again.
 * @param {{ env: object, group: Function, item: Function, button: Function, said(e: Error): void, draw(): void, redraw(focus: string): void,
 *   held: object, choose(): void }} ui `redraw(focus)`: from what is chosen, nothing fetched, then the focus to
 *   that selector. `held`: what is ticked on Manage synced data (sync-data.js), which `choose` opens.
 */
export function syncSetup(ui) {
  const { env, group, item, button, said, draw, redraw, held } = ui;
  /** Whether this computer starts or joins (STEPS), where the computers meet (WAYS), and with what (USING). */
  let step = "start";
  // Glyx's own server unless another was used last time.
  const saved = localStorage.getItem("glyx-sync-server") || "";
  let way = saved && saved !== PUBLIC_SERVER ? "server" : "glyx";
  const using = { start: "none", join: "code" };
  /** The fields of the forms, made once, so what is typed stays while the choices change. */
  const kept = {};
  const keep = (key, make) => (kept[key] ??= make());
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
    step = "start";
  };
  /** What stays on this computer alone from the start: what was unticked on Manage synced data. */
  const here = () => {
    const out = [...ticksOf(held).draft].filter(([, to]) => !to.size).map(([key]) => [key.split("\n")[0], key.split("\n")[1] ?? null]);
    return out.length ? { here: out } : {};
  };
  /** Starts or joins: in the group, nothing typed is kept. The key a start answers, or true; null when it did not. */
  const enter = async (cmd, args) => {
    try {
      const out = await env.invoke(cmd, cmd === "sync_start" ? { ...args, ...here() } : args);
      forget();
      return out ?? true;
    } catch (e) {
      said(e);
      return null;
    }
  };
  const join = async (args) => (await enter("sync_join", args)) && draw();

  /** A small segmented choice; the chosen option's note goes under the row's name. */
  const seg = (label, list, value, pick, attr = "using") => h("div", { class: "f-seg", role: "radiogroup", "aria-label": label },
    ...list.map(([id, name]) => h("button", { type: "button", role: "radio", "aria-checked": String(id === value), [`data-${attr}`]: id, onclick: () => pick(id) }, name)));
  /** The note of the option chosen in `list`. */
  const noteOf = (list, id) => list.find(([k]) => k === id)?.[2] || "";
  /** The form's last row: what happens, then the one button that does it. */
  const go = (note, action) => h("div", { class: "as-row sync-go" }, h("div", { class: "as-desc" }, note), action);

  /** The three ways, each a card that says what tells it from the others; the chosen one marked. */
  function ways() {
    const facts = [t("Kept in"), t("Account"), t("Speed"), t("Adding a computer")];
    return h("div", { class: "sync-ways", role: "radiogroup", "aria-label": t("The way it works") }, ...WAYS.map(([id, ico, name, line, ...says]) => h("button", {
      type: "button", class: "sync-way", role: "radio", "aria-checked": String(id === way), "data-way": id, onclick: () => ((way = id), redraw(`[data-way="${id}"]`)),
    }, h("span", { class: "sync-way-head" }, lineIcon(ico), h("span", { class: "sync-way-name" }, name), h("span", { class: "sync-dot", "aria-hidden": "true" })),
    h("span", { class: "as-desc" }, line),
    ...facts.map((f, i) => h("span", { class: "sync-fact" }, h("small", {}, f), says[i])))));
  }

  /** The page's groups, for `status` (sync_status). */
  function view(status) {
    // The name is the computer's own (sync_cmd.rs name_or_host); Computers › Rename changes it.
    const name = status.host || "";
    const why = status.state === "off" ? "" : hostText(status.error) || (status.state === "removed" ? t("This computer was removed from the group") : "");
    const state = statePanel(why ? "warn" : "off", t("Off"), [why && `${why}.`.replace("..", "."), t("Your data is on this computer only.")].filter(Boolean).join(" "));
    const pick = group(t("1. Choose the way it works"),
      t("They differ in where your data is kept. In every one it is sealed on this computer before it leaves, so whoever keeps it cannot read it."), ways());
    const apart = [...ticksOf(held).draft.values()].filter((to) => !to.size).length;
    const data = step !== "start" ? [] : [item(t("What syncs"),
      !apart ? t("Everything. You can choose now, or later.") : apart === 1 ? t("Everything but {n} thing, which stays on this computer.", { n: apart })
        : t("Everything but {n} things, which stay on this computer.", { n: apart }),
      h("button", { class: "btn small", type: "button", "data-view": "data", onclick: ui.choose }, t("Customize…")))];
    const guide = way === "server" && step === "start" ? [item(t("No server yet?"), t("It is one program, or one container."),
      h("button", { type: "button", class: "btn small", onclick: () => env.invoke("sync_guide_open").catch(said) }, t("How to run your own")))] : [];
    const form = group(t("2. This computer"), null, ...data, ...guide, ...(way === "folder" ? inFolder(name) : onServer(name)));
    const head = form.querySelector("h4");
    const bar = h("div", { class: "as-ghead" });
    head.before(bar);
    bar.append(head, seg(t("This computer"), STEPS, step, (id) => ((step = id), redraw(`[data-step="${id}"]`)), "step"));
    return [state, pick, form];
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
        const out = (await env.invoke(cmd, { ...args, ...(cmd === "sync_start" ? here() : {}), second: second.value() })) ?? true;
        forget();
        return out;
      } catch (e) {
        if (!second.ask(e)) said(e);
        return null;
      }
    };
    const how = using[step];
    const howLabel = step === "start" ? t("Account") : t("Join with");
    const howRow = item(howLabel, noteOf(USING[step], how), seg(howLabel, USING[step], how, (id) => ((using[step] = id), redraw(`[data-using="${id}"]`))));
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
        const key = await enter("sync_start", { ...onTheServer(server, name), login: null, password: null, signup: false });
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
    const enterIt = button(t("Join"), () => {
      // An invite is 13 characters and a check, a recovery key 26: told apart by length.
      const typed = code.value.replace(/[\s-]/g, "");
      return join({ ...onTheServer(server, name), how: typed.length > 16 ? "recovery" : "invite", code: code.value.trim() });
    }, "primary");
    return [...serverRows, howRow, item(t("Code"), null, code), go(joined, enterIt)];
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
        const key = await enter("sync_start", there());
        if (!key) return;
        await showCode(t("Your group's code"), [
          `${t("Type this on each of your other computers to bring it into the group (Settings › Sync › Your folder › Join a group, the same folder).")} `
            + t("It is also the one way back in when every computer is lost."),
          t("Glyx cannot show it again. Write it down, or keep it in a password manager, before you go on."),
        ], key, { retype: true });
        draw();
      }, "primary");
      return [kindRow, ...placeRows,
        go(t("Starts a group there. The group's code shown next is what your other computers type to come in."), start)];
    }
    const enterIt = button(t("Join"), () => {
      // An invite is 13 characters and a check, the group's code 26: told apart by length.
      const typed = code.value.replace(/[\s-]/g, "");
      return join({ ...there(), how: typed.length > 16 ? "recovery" : "invite", code: code.value.trim() });
    }, "primary");
    return [kindRow, ...placeRows,
      item(t("Code"), t("The group's code, or an invite code made on a computer that syncs."), code),
      go(t("Brings its data here, and this computer's there: nothing of either is taken out."), enterIt)];
  }

  return { view };
}
