// node --test test/shell/sync-account.test.mjs
// Settings › Sync, the account beside its password (sync-account.js, docs/sync.md §4.7): what its
// rows say, a dialog that brings up a code field when the sync server asks for one, the backup
// codes shown until they are said to be saved, turning the second step on, and a sign-in on the
// page whose code field shows only once it is asked for.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const dom = fakeDom();
dom.install();
const { document, el } = dom;
document.body.append(el("div", { id: "win" }));
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
const { accountRows, askForm, codeStep, emailNote, grouped, needsCode, showBackupCodes, stepNote } = await import("../../src/sync-account.js");
const { syncPage } = await import("../../src/sync-settings.js");

const tick = () => new Promise((r) => setImmediate(r));
const group = (title, note, ...rows) => el("div", { class: "as-group" }, el("h4", {}, title), note ? el("p", { class: "as-hint" }, note) : "", el("div", { class: "as-card" }, ...rows));
const item = (label, note, control = "") => el("div", { class: "as-row" }, el("div", { class: "as-text" }, el("div", { class: "as-label" }, label), note ? el("div", { class: "as-desc" }, note) : ""),
  el("div", { class: "as-ctl" }, control));
const button = (label, run) => {
  const b = el("button", {}, label);
  b.addEventListener("click", run);
  return b;
};
const modal = () => document.querySelector(".modal");
const field = (label) => modal().querySelectorAll("input").find((i) => i.getAttribute("aria-label") === label);
const submit = () => modal().querySelector("form").fire("submit");
/** A refusal as the host gives it. */
const refusal = (code, message) => Object.assign(new Error(message), { code });
const ASKED = "Type the 6-digit code your authenticator app shows for this account, or one of your backup codes.";

test("the rows say whether the second step is on, how many backup codes are left, and what the email is for", () => {
  assert.match(stepNote({ totp: false }), /^Off: the password alone signs in/);
  assert.match(stepNote({ totp: true, backup: 10 }), /^On: .* 10 backup codes left\.$/);
  assert.match(stepNote({ totp: true, backup: 1 }), /1 backup code left; turn it off and on again for new ones\.$/);
  assert.match(emailNote({ email: "me@example.com" }), /^me@example\.com: .*joins, and a new computer that signs in is asked for a code sent there\.$/);
  assert.match(emailNote({ email: "me@example.com", totp: true }), /^me@example\.com: you are told there when a computer joins\.$/, "with the authenticator, no code by email");
  assert.match(emailNote({}), /^None\. With one, /);
  assert.equal(grouped("JBSWY3DPEHPK3PXP"), "JBSW Y3DP EHPK 3PXP");
  assert.equal(needsCode(refusal("PERMISSION_DENIED", ASKED)), true);
  assert.equal(needsCode(refusal("BAD_ARGS", "The password is not right.")), false);
});

test("a dialog brings up the code field when the server asks, sends the code with the next try, and says other refusals under its fields", async () => {
  const tries = [];
  const done = askForm({ title: "Your account", fields: [{ name: "password", label: "Password", type: "password" }], run: async (v) => {
    tries.push(v);
    if (tries.length === 1) throw refusal("PERMISSION_DENIED", ASKED);
    if (tries.length === 2) throw refusal("BAD_ARGS", "That code is not right, or it was used already.");
    return "signed in";
  } });
  const codeBox = () => field("Code").parentNode;
  assert.equal(codeBox().hidden, true, "no code field before it is asked for");
  field("Password").value = "a long password";
  submit();
  await tick();
  assert.equal(codeBox().hidden, false);
  assert.equal(codeBox().textContent, ASKED, "it says what code");
  field("Code").value = " 123456 ";
  submit();
  await tick();
  assert.equal(modal().querySelector('[role="alert"]').textContent, "That code is not right, or it was used already.");
  field("Code").value = "654321";
  submit();
  assert.equal(await done, "signed in");
  assert.deepEqual(tries, [{ password: "a long password", code: "" }, { password: "a long password", code: "123456" }, { password: "a long password", code: "654321" }]);
  assert.equal(modal(), null);
});

test("the backup codes stay until they are said to be saved", async () => {
  let closed = false;
  const shown = showBackupCodes(["AAAAA-BBBBB", "CCCCC-DDDDD"]).then(() => (closed = true));
  assert.equal(modal().querySelector(".sync-backup").textContent, "AAAAA-BBBBBCCCCC-DDDDD");
  modal().querySelector(".d-head .ibtn").click();
  assert.ok(modal(), "✕ keeps it open");
  assert.match(modal().querySelector('[role="alert"]').textContent, /Save them first/);
  const go = modal().querySelectorAll("button").find((b) => b.textContent === "Continue");
  assert.equal(go.disabled, true);
  submit();
  assert.ok(modal(), "not before the box is ticked");
  const box = modal().querySelector('input[type="checkbox"]');
  box.checked = true;
  box.fire("change");
  assert.equal(go.disabled, false);
  submit();
  await shown;
  assert.equal(closed, true);
  assert.equal(modal(), null);
});

test("turning the second step on: the password first, then the key and a code, then the backup codes", async () => {
  const calls = [];
  const env = {
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "sync_totp_begin") return { secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/Glyx%20sync:owner?secret=JBSWY3DPEHPK3PXP" };
      if (cmd === "sync_totp_on") return ["AAAAA-BBBBB"];
      return null;
    },
    notify: (m) => calls.push(["notify", m]),
  };
  let drawn = 0;
  const rows = accountRows({ env, item, button }, { login: "owner", open: false, second: { totp: false, backup: 0, email: null, mail: false } }, () => drawn++);
  assert.deepEqual(rows.map((r) => r.querySelector(".as-label").textContent), ["Second step at sign-in"], "no email row when the server sends no mail");
  rows[0].querySelector("button").click();
  await tick();
  field("The account's password").value = "a long password";
  submit();
  await tick();
  await tick();
  assert.equal(modal().querySelector(".sync-code").textContent, "JBSW Y3DP EHPK 3PXP");
  assert.match(modal().querySelector(".sync-link").textContent, /^otpauth:\/\/totp\//);
  field("6-digit code").value = "123456";
  submit();
  await tick();
  await tick();
  assert.ok(modal().querySelector(".sync-backup"), "the backup codes, next");
  const box = modal().querySelector('input[type="checkbox"]');
  box.checked = true;
  box.fire("change");
  submit();
  await tick();
  assert.deepEqual(calls.filter(([c]) => c !== "notify"), [
    ["sync_account_open", { password: "a long password", code: null }], ["sync_totp_begin", undefined], ["sync_totp_on", { code: "123456" }]]);
  assert.equal(drawn, 1);
  // With mail, the email row; on, Turn off.
  const on = accountRows({ env, item, button }, { login: "owner", second: { totp: true, backup: 9, email: "me@example.com", mail: true } }, () => {});
  assert.deepEqual(on.map((r) => r.querySelector(".as-label").textContent), ["Second step at sign-in", "Email"]);
  assert.deepEqual(on.map((r) => r.querySelectorAll("button").map((b) => b.textContent)), [["Turn off…"], ["Change…", "Remove…"]]);
  assert.deepEqual(accountRows({ env, item, button }, null, () => {}), [], "no account, no rows");
});

test("a sign-in on the page shows its code field only once the server asks, then sends the code with it", async () => {
  const row = codeStep(item);
  assert.equal(row.row.hidden, true);
  assert.equal(row.value(), null);
  assert.equal(row.ask(refusal("BAD_ARGS", "The login or the password is not right.")), false);
  assert.equal(row.ask(refusal("PERMISSION_DENIED", ASKED)), true);
  assert.equal(row.row.hidden, false);
  assert.equal(row.row.querySelector(".as-desc").textContent, ASKED);

  const calls = [];
  const env = {
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "sync_status") return { state: "off", host: "HOME-PC" };
      if (cmd === "sync_join" && !args.second) throw refusal("PERMISSION_DENIED", ASKED);
      return null;
    },
    notify: (m) => calls.push(["notify", m]),
  };
  const [root] = syncPage({ env, group, item });
  document.body.append(root);
  await tick();
  root.querySelector('[data-step="join"]').click();
  root.querySelector('[data-way="server"]').click();
  root.querySelector('[data-using="account"]').click();
  await tick();
  const input = (label) => root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === label);
  const codeRow = () => root.querySelectorAll(".as-row").find((r) => r.querySelector(".as-label")?.textContent === "Sign-in code");
  assert.equal(codeRow().hidden, true);
  input("Server address").value = "https://sync.example.com";
  input("Login").value = "owner";
  input("Password").value = "a long password";
  const signIn = root.querySelectorAll("button").find((b) => b.textContent === "Sign in");
  signIn.click();
  await tick();
  assert.equal(codeRow().hidden, false, "asked: the field shows");
  assert.equal(calls.filter(([c]) => c === "notify").length, 0, "said in the row, not as a notice");
  assert.equal(input("Password").value, "a long password", "the password stays for the next try");
  codeRow().querySelector("input").value = "123456";
  const password = input("Password");
  signIn.click();
  await tick();
  const joins = calls.filter(([c]) => c === "sync_join").map(([, a]) => [a.how, a.code, a.second]);
  assert.deepEqual(joins, [["login", "owner", null], ["login", "owner", "123456"]]);
  assert.equal(password.value, "", "signed in: the password is let go of");
  // In the group, the forms start over: nothing typed to come in waits in a field for Leave….
  assert.equal(input("Password"), undefined);
  root.remove();
});
