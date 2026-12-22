// The account page of glyx-sync (docs/sync.md §5.5): the computers of the account's group, with no computer at hand.
// It signs in with a key made from the password in this page, and from then on holds a session the server gave it, in
// memory only: closing the tab signs out. It holds no key of the group, so it reads no data and makes no invite.

import { FLOOR, authKey, b64 } from "./kdf.js";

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
  showSso(account.sso);
  const notice = !account.group ? `This account syncs nothing yet. In Glyx, on the computer that has your data: Settings › Sync › Sync server › Start a new group, the server ${location.origin}, With an account, and sign in with this one.`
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

/**
 * What the form does: "in" signs in with the password; "new" makes an account, then signs in;
 * "sso-new" makes the account for the person a provider just signed in (a login and a password,
 * as "new"); "sso-code" asks the second step's code of an account a provider signed in to.
 */
let mode = "in";
/** The ticket the server gave for the person a provider signed in, while it is taken up. */
let ticket = null;

const TEXT = {
  in: ["Sign in", "See the computers that sync with your account, and remove one you no longer have."],
  new: ["Create the account", "An account lets your computers find each other by its login and password. Your data stays sealed: the account holds no key that reads it."],
  "sso-new": ["Create the account", ""],
  "sso-code": ["Go on", ""],
};

function setMode(next, lead) {
  mode = next;
  const making = mode === "new" || mode === "sso-new";
  $("tab-in").setAttribute("aria-selected", String(mode === "in"));
  $("tab-new").setAttribute("aria-selected", String(mode === "new"));
  $("tabs").hidden = mode.startsWith("sso");
  $("login-row").hidden = mode === "sso-code";
  $("password-row").hidden = mode === "sso-code";
  $("password").required = mode !== "sso-code";
  $("login").required = mode !== "sso-code";
  $("again-row").hidden = !making;
  $("rules").hidden = !making;
  $("again").required = making;
  $("password").autocomplete = making ? "new-password" : "current-password";
  $("go").textContent = TEXT[mode][0];
  $("lead").textContent = lead ?? TEXT[mode][1];
  $("providers").hidden = mode.startsWith("sso") || !$("providers").childElementCount;
  $("cancel").hidden = !mode.startsWith("sso");
  $("problem").textContent = "";
  made = null;
  if (mode !== "sso-code") $("code-row").hidden = true;
}

const LOGIN = /^[a-z0-9@._+-]{3,64}$/;

/** A new password's costs and the key the server checks it by, as Glyx makes them (client.rs `password_keys`). */
async function newKey(login, password, again, bar) {
  if (!LOGIN.test(login)) throw new Error("A login is 3 to 64 letters, digits and @ . _ - +.");
  if ([...password].length < 8) throw new Error("The password needs at least 8 characters.");
  if (password !== again) throw new Error("The two passwords are not the same.");
  const kdf = { alg: "argon2id", salt: b64(crypto.getRandomValues(new Uint8Array(16))), m: FLOOR.m, t: FLOOR.t, p: 1 };
  return { kdf, auth: b64(await authKey(password, kdf, (done) => (bar.value = done))) };
}

const SIGNUP_SAID = {
  TAKEN: "That login is taken. Choose another, or sign in if it is yours.",
  SIGNUP_CLOSED: "This server takes no new accounts.",
  SLOW_DOWN: "Too many accounts were made from here lately. Try again in ten minutes.",
  SSO_EXPIRED: "That sign-in has run out. Start it again.",
  LINKED: "That sign-in has an account already. Sign in with it.",
};
const signupSaid = (e) => (SIGNUP_SAID[e.code] ? new Error(SIGNUP_SAID[e.code]) : e);

function signedOut(why = "") {
  session = null;
  made = null;
  ticket = null;
  clearInterval(timer);
  $("account").hidden = true;
  $("out-of").hidden = false;
  setMode("in");
  $("problem").textContent = why;
  $("password").value = "";
  $("again").value = "";
  $("code").value = "";
  $("code-row").hidden = true;
}

async function signedIn(token) {
  session = token;
  made = null;
  ticket = null;
  for (const id of ["code", "password", "again"]) $(id).value = "";
  $("code-row").hidden = true;
  $("out-of").hidden = true;
  $("account").hidden = false;
  setMode("in");
  await load();
  timer = setInterval(() => document.visibilityState === "visible" && load(), 30000);
}

/** The second step's code is asked: the row shows, and the form waits for it. */
function askCode(how) {
  $("code-why").textContent = CODE_WHY[how] || "Code";
  $("code-row").hidden = false;
  $("code").value = "";
  $("code").focus();
}

const said = (e) => (e.code === "WRONG_LOGIN" ? new Error("The login or the password is not right.")
  : e.code === "WRONG_CODE" ? new Error("That code is not right, or it was used already.") : e);

/** Takes up the person a provider signed in: the account they are connected to, or one to make. */
async function ssoSession(code = "") {
  let r;
  try {
    r = await api("POST", "/v1/sso/session", { ticket, code });
  } catch (e) {
    if (e.code === "CODE_NEEDED") {
      setMode("sso-code", "Your account asks for a second step.");
      askCode(e.how);
      throw new Error("");
    }
    if (e.code === "SSO_EXPIRED") ticket = null;
    throw e.code === "SSO_EXPIRED" ? new Error(SIGNUP_SAID.SSO_EXPIRED) : said(e);
  }
  if (r.session) return signedIn(r.session);
  // Nobody here yet: an account to make, with a password of its own.
  if (!r.signup) {
    ticket = null;
    throw new Error(`No account here is connected to that ${r.provider || "sign-in"}, and this server takes no new accounts.`);
  }
  $("login").value = r.email || "";
  setMode("sso-new", `Signed in with ${r.provider}${r.email ? ` as ${r.email}` : ""}. Make your Glyx sync account: choose a login, and a password. `
    + `${r.provider} signs you in to this page; the password is what opens your data on a new computer, in Glyx.`);
  $("password").focus();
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
    if (mode === "sso-code") return await ssoSession(code);
    if (mode === "sso-new") {
      const key = await newKey(login, password, $("again").value, bar);
      const r = await api("POST", "/v1/sso/signup", { ticket, login, ...key }).catch((e) => { throw signupSaid(e); });
      return await signedIn(r.session);
    }
    if (mode === "new") {
      const key = await newKey(login, password, $("again").value, bar);
      await api("POST", "/v1/accounts", { login, ...key }).catch((e) => { throw signupSaid(e); });
      made = { login, password, auth: key.auth };
      mode = "in";
    }
    if (made?.login !== login || made?.password !== password) {
      // A login no account has is given made-up costs, and fails below as a wrong password does: said the same way.
      const kdf = await api("GET", `/v1/accounts/${encodeURIComponent(login)}/kdf`);
      made = { login, password, auth: b64(await authKey(password, kdf.kdf, (done) => (bar.value = done))) };
    }
    const token = (await api("POST", "/v1/sessions", { login, auth: made.auth, code }).catch((e) => {
      // The password is right: the second step's code is asked for (sent by email, or from an authenticator).
      if (e.code === "CODE_NEEDED") askCode(e.how);
      throw e.code === "CODE_NEEDED" ? new Error("") : said(e);
    })).session;
    await signedIn(token);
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

$("tab-in").onclick = () => setMode("in");
$("tab-new").onclick = () => setMode("new");
$("cancel").onclick = () => signedOut();

/** The account's providers on this page: those it signs in with, and those it could. */
function showSso(sso) {
  const linked = sso?.linked || [];
  const providers = sso?.providers || [];
  $("sso-part").hidden = !providers.length && !linked.length;
  const name = (id) => providers.find((p) => p.id === id)?.name || id;
  const rows = providers.map((p) => {
    const l = linked.find((x) => x.provider === p.id);
    const act = el("button", { type: "button", className: l ? "quiet" : "", textContent: l ? "Disconnect" : `Connect ${p.name}` });
    act.onclick = async () => {
      act.disabled = true;
      try {
        if (l) {
          await api("DELETE", `/v1/account/sso/${encodeURIComponent(p.id)}`);
          await load();
        } else {
          location.href = (await api("POST", "/v1/account/sso", { provider: p.id })).go;
        }
      } catch (e) {
        if (e.code === "SIGNED_OUT") return signedOut("To change how you sign in here, sign in again: the server asks for a sign-in of the last ten minutes.");
        if (e.code === "PASSWORD_NEEDED") return signedOut("To change how you sign in here, sign in with your login and password.");
        alert(e.message);
        act.disabled = false;
      }
    };
    return el("div", { className: "sso-row" }, el("span", {}, el("b", {}, p.name), l ? ` · ${l.email || "connected"}` : " · not connected"), act);
  });
  // One no longer offered by the server still shows, to be disconnected.
  for (const l of linked.filter((x) => !providers.some((p) => p.id === x.provider))) {
    rows.push(el("div", { className: "sso-row" }, el("span", {}, el("b", {}, name(l.provider)), ` · ${l.email || "connected"}`)));
  }
  $("sso-list").replaceChildren(...rows);
}

const SSO_ERROR = {
  expired: "That sign-in took too long, or was used already. Start it again.",
  cancelled: "The sign-in was cancelled.",
  provider: "The sign-in could not be finished with the provider. Try again in a moment.",
  taken: "That sign-in is connected to another account already.",
};

$("where").textContent = location.host;
$("here").textContent = location.origin;
// What this server takes: sign-up shows only where it is open, a provider's button only where one is set up.
const info = api("GET", "/v1/info").then((i) => {
  $("tab-new").hidden = !i.signup;
  $("step-account").hidden = !i.signup;
  $("providers").replaceChildren(...(i.sso || []).map((p) => el("a", { className: "sso-btn", href: `/sso/${encodeURIComponent(p.id)}`, textContent: `Continue with ${p.name}` })));
  $("providers").hidden = !(i.sso || []).length || mode.startsWith("sso");
  return i;
}).catch(() => ({}));

// Back from a provider: the ticket, a provider connected, or why not. Read once, then gone from the address.
const back = new URLSearchParams(location.hash.slice(1));
if ([...back.keys()].length) history.replaceState(null, "", location.pathname);
if (back.get("sso")) {
  ticket = back.get("sso");
  info.then(() => ssoSession()).catch((e) => ($("problem").textContent = e.message));
} else if (back.get("sso-linked")) {
  info.then((i) => {
    const p = (i.sso || []).find((x) => x.id === back.get("sso-linked"));
    $("problem").textContent = "";
    $("lead").textContent = `${p?.name || "The provider"} is connected to your account. Sign in with it, or with your password.`;
  });
} else if (back.get("sso-error")) {
  $("problem").textContent = SSO_ERROR[back.get("sso-error")] || SSO_ERROR.provider;
}
