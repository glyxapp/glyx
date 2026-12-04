// The account page of glyx-sync (docs/sync.md §5.5): the computers of the account's group, with no computer at hand.
// It signs in with a key made from the password in this page, and from then on holds a session the server gave it, in
// memory only: closing the tab signs out. It holds no key of the group, so it reads no data and makes no invite.

import { authKey, b64 } from "./kdf.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== ""));
  return node;
};

let session = null;
let timer = 0;

/** A call to the server: its answer, or an error with the server's sentence and code. */
async function api(method, path, body) {
  const headers = session ? { authorization: `Bearer ${session}` } : {};
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // A login tried with too many wrong passwords lately: the server checks none for it until the time it gives.
    const wait = res.status === 429 ? Number(res.headers.get("retry-after")) : 0;
    const message = wait > 0
      ? `Too many wrong passwords were tried for this login lately. Try again in ${wait} second${wait === 1 ? "" : "s"}.`
      : (data && data.message) || `The server answered ${res.status}.`;
    throw Object.assign(new Error(message), { code: data && data.code, how: data && data.how });
  }
  return data;
}

const day = (ms) => (ms ? new Date(ms).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "");
const time = (ms) => (ms ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const size = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil((bytes || 0) / 1024)} KB`);

function ago(ms, now) {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return day(ms);
}

const HOW = { first: "made the group", invite: "with an invite", recovery: "with the recovery key", login: "signed in" };

function show(account) {
  const now = account.time || Date.now();
  $("who").textContent = account.login;
  const names = Object.fromEntries((account.devices || []).map((d) => [d.id, d.name]));
  const live = (account.devices || []).filter((d) => !d.removed);
  // The second step at sign-in and the email are set in Glyx (Settings › Sync); here they are only said.
  const second = account.second || {};
  const signIn = [["Second step at sign-in", second.totp ? `On, ${second.backup} backup code${second.backup === 1 ? "" : "s"} left` : "Off"],
    ...(second.mail ? [["Email", second.email || "None"]] : [])];
  const facts = account.group
    ? [["Computers", String(live.length)], ["Data on the server", `${size(account.used)} of ${size(account.quota)}`], ["Earlier versions kept", size(account.kept)],
      ["Entries", String(account.blocks || 0)], ["Account made", day(account.created)], ...signIn]
    : [["Account made", day(account.created)], ...signIn];
  $("facts").replaceChildren(...facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
  const notice = !account.group ? "This account syncs nothing yet. In Glyx: Settings › Sync, sign in, on the computer that has your data."
    : account.rotate ? "A computer was removed here. Your other computers change the key they seal your data with as soon as one of them is on." : "";
  $("notice").hidden = !notice;
  $("notice").textContent = notice;

  const rows = (account.devices || []).slice().sort((a, b) => (a.removed || 0) - (b.removed || 0) || b.seen - a.seen).map((d) => {
    const remove = el("button", { type: "button", className: "danger", textContent: "Remove" });
    remove.onclick = async () => {
      if (!confirm(`Remove ${d.name}? It can no longer sync. What it already holds stays on it.`)) return;
      remove.disabled = true;
      try {
        await api("DELETE", `/v1/account/devices/${encodeURIComponent(d.id)}`);
        await load();
      } catch (e) {
        // Removing a computer takes a sign-in of the last ten minutes.
        if (e.code === "SIGNED_OUT") return signedOut("To remove a computer, sign in again: the server asks for a sign-in of the last ten minutes.");
        alert(e.message);
        remove.disabled = false;
      }
    };
    const state = d.removed ? `removed ${day(d.removed)}` : d.behind ? `${d.behind} change${d.behind === 1 ? "" : "s"} behind` : "up to date";
    return el("tr", { className: d.removed ? "gone" : "" }, el("td", {}, d.name), el("td", {}, `${day(d.joined)}, ${HOW[d.via] || d.via}`),
      el("td", { className: "num" }, ago(d.seen, now)), el("td", {}, state), el("td", {}, d.removed ? "" : remove));
  });
  $("devices").tBodies[0].replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 5, className: "empty", textContent: "No computer syncs with this account yet." }))]));

  const invites = account.invites || [];
  $("invites").textContent = invites.length
    ? invites.map((i) => `One made on ${names[i.by] || "a computer"}, good until ${time(i.expires)}.`).join(" ") + " Each lets one computer in; cancel one in Glyx."
    : "None.";

  const log = (account.log || []).map((l) => el("tr", {}, el("td", { className: "num" }, time(l.at)), el("td", {}, l.what), el("td", {}, names[l.device] || l.device || ""), el("td", {}, l.from || "")));
  $("log").tBodies[0].replaceChildren(...(log.length ? log : [el("tr", {}, el("td", { colSpan: 4, className: "empty", textContent: "Nothing yet." }))]));
}

async function load() {
  try {
    show(await api("GET", "/v1/account"));
  } catch (e) {
    // The session ran out (an hour), or the password was changed in Glyx: back to the form.
    if (e.code === "SIGNED_OUT") return signedOut("You were signed out. Sign in again.");
    $("notice").hidden = false;
    $("notice").textContent = e.message;
  }
}

/** The second step's code: asked once the password is right and the server wants one. */
const CODE_WHY = {
  totp: "The code from your authenticator app, or a backup code",
  email: "The code just sent to the account's email",
};

/** The key made from the password, kept while the code is asked, so it is not made again. */
let made = null;

function signedOut(why = "") {
  session = null;
  made = null;
  clearInterval(timer);
  $("account").hidden = true;
  $("sign-in").hidden = false;
  $("problem").textContent = why;
  $("password").value = "";
  $("code").value = "";
  $("code-row").hidden = true;
}

$("form").onsubmit = async (event) => {
  event.preventDefault();
  const [login, password, code] = [$("login").value.trim().toLowerCase(), $("password").value, $("code").value.trim()];
  const [go, bar] = [$("go"), $("progress")];
  $("problem").textContent = "";
  go.disabled = true;
  bar.hidden = false;
  bar.value = 0;
  try {
    if (made?.login !== login || made?.password !== password) {
      // A login no account has is given made-up costs, and fails below as a wrong password does: said the same way.
      const kdf = await api("GET", `/v1/accounts/${encodeURIComponent(login)}/kdf`);
      made = { login, password, auth: b64(await authKey(password, kdf.kdf, (done) => (bar.value = done))) };
    }
    session = (await api("POST", "/v1/sessions", { login, auth: made.auth, code }).catch((e) => {
      if (e.code === "CODE_NEEDED") {
        // The password is right: the second step's code is asked for (sent by email, or from an authenticator).
        $("code-why").textContent = CODE_WHY[e.how] || "Code";
        $("code-row").hidden = false;
        $("code").value = "";
        $("code").focus();
      }
      throw e.code === "WRONG_LOGIN" ? new Error("The login or the password is not right.")
        : e.code === "WRONG_CODE" ? new Error("That code is not right, or it was used already.")
          : e.code === "CODE_NEEDED" ? new Error("") : e;
    })).session;
    made = null;
    $("code").value = "";
    $("code-row").hidden = true;
    $("password").value = "";
    $("sign-in").hidden = true;
    $("account").hidden = false;
    await load();
    timer = setInterval(() => document.visibilityState === "visible" && load(), 30000);
  } catch (e) {
    $("problem").textContent = e.message;
  } finally {
    go.disabled = false;
    bar.hidden = true;
  }
};

$("out").onclick = async () => {
  await api("DELETE", "/v1/sessions").catch(() => {});
  signedOut();
};

$("where").textContent = location.host;
