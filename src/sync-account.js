// Settings › Sync, the account beside its password (docs/sync.md §4.7): a second step at sign-in
// (a code from an authenticator app, with backup codes for when it is lost) and an email the
// sync server sends codes and notes to, when it sends mail at all. The host signs in to the
// account for these and keeps the session (sync_account_open); a password, a code or a secret
// typed or shown here is gone with its dialog.

import { ask, modal } from "./dialog.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

/** Whether a refusal is the sync server asking for the second step's code (sync_cmd.rs `refused`). */
export const needsCode = (e) => e?.code === "PERMISSION_DENIED";

/** An authenticator's key as it is easier to type: in groups of 4. */
export const grouped = (secret) => String(secret ?? "").replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");

/** What the row of the second step says: off, or on with how many backup codes are left. */
export function stepNote(second = {}) {
  if (!second.totp) return t("Off: the password alone signs in. Turned on, a code from an authenticator app is asked too.");
  const n = second.backup ?? 0;
  const left = n === 1 ? t("{n} backup code left", { n }) : t("{n} backup codes left", { n });
  return n <= 3 ? t("On: a code from your authenticator app is asked with the password. {left}; turn it off and on again for new ones.", { left })
    : t("On: a code from your authenticator app is asked with the password. {left}.", { left });
}

/** What the row of the email says. */
export function emailNote(second = {}) {
  const { email } = second;
  if (second.totp) return email ? t("{email}: you are told there when a computer joins.", { email }) : t("None. With one, you are told there when a computer joins.");
  return email ? t("{email}: you are told there when a computer joins, and a new computer that signs in is asked for a code sent there.", { email })
    : t("None. With one, you are told there when a computer joins, and a new computer that signs in is asked for a code sent there.");
}

/**
 * A dialog that does its work itself: on submit `run(values)` is called, and what it resolves to
 * closes the dialog and is what this resolves to (null when dismissed). A refusal is said under
 * the fields and the dialog stays; the server asking for the second step's code brings up a field
 * for it, whose value is `values.code` from then on.
 * `fields`: [{ name, label, type?, autocomplete? }]; `lines`: text or nodes above them.
 */
export function askForm({ title, lines = [], fields, submit = t("OK"), run }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      close?.();
      resolve(v);
    };
    const close = modal(title, (body) => {
      const inputs = fields.map((f) => h("input", { class: "f-input", type: f.type || "text", name: f.name, autocomplete: f.autocomplete || "off", spellcheck: "false",
        placeholder: f.label, "aria-label": f.label }));
      const code = h("input", { class: "f-input", type: "text", name: "code", inputmode: "numeric", autocomplete: "one-time-code", spellcheck: "false",
        placeholder: t("Code"), "aria-label": t("Code") });
      const asked = h("p", { class: "m-text" });
      const codeBox = h("div", { class: "sync-fields", hidden: true }, asked, code);
      const problem = h("p", { class: "m-text sync-retype-problem", role: "alert" });
      const go = h("button", { class: "btn primary", type: "submit" }, submit);
      const values = () => ({ ...Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value])), code: codeBox.hidden ? "" : code.value.trim() });
      const send = async (e) => {
        e.preventDefault();
        go.disabled = true;
        problem.textContent = "";
        try {
          finish((await run(values())) ?? true);
        } catch (err) {
          if (needsCode(err)) {
            codeBox.hidden = false;
            asked.textContent = err.message;
            code.value = "";
            code.focus?.();
          } else {
            problem.textContent = err?.message || String(err);
          }
        } finally {
          go.disabled = false;
        }
      };
      body.append(h("form", { class: "pin-form", onsubmit: send },
        ...lines.map((l) => (typeof l === "string" ? h("p", { class: "m-text" }, l) : l)),
        h("div", { class: "sync-fields" }, ...inputs), codeBox, problem,
        h("div", { class: "d-actions" }, h("button", { class: "btn", type: "button", onclick: () => finish(null) }, t("Cancel")), go)));
      setTimeout(() => inputs[0]?.focus?.());
    }, () => finish(null));
  });
}

/**
 * The ten backup codes, shown once: the dialog stays until the person says they saved them
 * (✕, Esc and a click outside say so instead of closing it).
 */
export function showBackupCodes(codes) {
  return new Promise((resolve) => {
    let saved = false;
    const problem = h("p", { class: "m-text sync-retype-problem", role: "alert" });
    modal(t("Your backup codes"), (body, shut) => {
      const box = h("input", { type: "checkbox", class: "f-switch", "aria-label": t("I saved them") });
      const go = h("button", { class: "btn primary", type: "submit", disabled: true }, t("Continue"));
      box.addEventListener("change", () => ((go.disabled = !box.checked), (problem.textContent = "")));
      body.append(h("form", { class: "pin-form", onsubmit: (e) => (e.preventDefault(), box.checked && ((saved = true), shut())) },
        h("p", { class: "m-text" }, t("Each signs in once in place of a code, if you lose the authenticator app. Glyx cannot show them again.")),
        h("div", { class: "sync-backup" }, ...codes.map((c) => h("span", {}, c))),
        h("p", { class: "m-text" }, t("Keep them somewhere other than this computer: printed, or in a password manager.")),
        h("label", { class: "sync-saved" }, box, t("I saved them")), problem,
        h("div", { class: "d-actions" }, go)));
    }, () => resolve(), () => {
      if (saved) return false;
      problem.textContent = t("Save them first: Glyx cannot show them again.");
      return true;
    });
  });
}

/**
 * The code of a sign-in on Settings' page itself (not in a dialog): a row hidden until the server
 * asks for it. `ask(e)` shows it when `e` is that ask, and says whether it was; `value()` is what
 * to send, or null.
 */
export function codeStep(item) {
  const input = h("input", { class: "f-input", type: "text", inputmode: "numeric", autocomplete: "one-time-code", spellcheck: "false", placeholder: t("Code") });
  const note = h("div", { class: "as-desc" });
  const row = item(t("Sign-in code"), note, input);
  row.hidden = true;
  return {
    row,
    value: () => (row.hidden ? null : input.value.trim() || null),
    ask(e) {
      if (!needsCode(e)) return false;
      row.hidden = false;
      note.textContent = e.message;
      input.value = "";
      input.focus?.();
      return true;
    },
  };
}

/**
 * The rows of the account in Settings › Sync: its second step, and its email when the server
 * sends mail. `account`: what sync_account answered; `done` draws the page again.
 */
export function accountRows({ env, item, button }, account, done) {
  if (!account?.login) return [];
  const second = account.second || {};
  const said = (e) => env.notify(e?.message || String(e));
  const password = { name: "password", label: t("The account's password"), type: "password", autocomplete: "current-password" };
  // Signed in to the account for a while: its password (and the code, when asked) first.
  let open = !!account.open;
  const unlock = async () => open || (open = !!(await askForm({ title: t("Your account"), fields: [password], submit: t("Go on"),
    lines: [t("Type the account's password to change how you sign in.")],
    run: (v) => env.invoke("sync_account_open", { password: v.password, code: v.code || null }) })));

  const turnOn = async () => {
    if (!(await unlock())) return;
    let setup;
    try {
      setup = await env.invoke("sync_totp_begin");
    } catch (e) {
      return said(e);
    }
    const codes = await askForm({ title: t("Second step at sign-in"), submit: t("Turn on"),
      lines: [t("Add the account to an authenticator app on your phone, or on another device: type this key into it, or open the link below with it."),
        h("p", { class: "sync-code" }, grouped(setup.secret)), h("p", { class: "sync-link" }, setup.uri),
        `${t("Not only in Glyx's Authenticator on this computer: lose the computer and you lose the code with it.")} `
          + t("Then type the 6-digit code the app shows.")],
      fields: [{ name: "totp", label: t("6-digit code") }],
      run: (v) => env.invoke("sync_totp_on", { code: v.totp }) });
    if (!codes) return;
    await showBackupCodes(codes);
    env.notify(t("The second step is on."));
    done();
  };

  const turnOff = async () => {
    const off = await askForm({ title: t("Turn off the second step"), submit: t("Turn off"),
      lines: [t("The password alone will sign in again. Type it, and a code from your authenticator app or a backup code.")],
      fields: [password, { name: "totp", label: t("Code or backup code") }],
      run: (v) => env.invoke("sync_totp_off", { password: v.password, code: v.totp }) });
    if (off) done();
  };

  const setEmail = async () => {
    if (!(await unlock())) return;
    const sent = await askForm({ title: t("Email"), submit: t("Send a code"),
      lines: [t("The sync server sends a code to it, to be sure it is yours.")],
      fields: [{ name: "email", label: t("Email address"), type: "email", autocomplete: "email" }],
      run: (v) => env.invoke("sync_email_set", { email: v.email }) });
    if (!sent) return;
    const email = await askForm({ title: t("Email"), lines: [t("Type the code sent to {email}. It is good for 10 minutes.", { email: sent })],
      fields: [{ name: "sent", label: t("Code") }], run: (v) => env.invoke("sync_email_verify", { code: v.sent }) });
    if (email) env.notify(t("The account's email is {email}.", { email }));
    done();
  };

  const removeEmail = async () => {
    if (!(await unlock())) return;
    const sure = await ask(t("Remove {email} from the account? Nothing is sent there any more; the address is told.", { email: second.email }),
      [[t("Remove"), "primary", true], [t("Cancel"), "", false]]);
    if (!sure) return;
    try {
      await env.invoke("sync_email_remove");
    } catch (e) {
      said(e);
    }
    done();
  };

  const rows = [item(t("Second step at sign-in"), stepNote(second), second.totp ? button(t("Turn off…"), turnOff) : button(t("Turn on…"), turnOn))];
  if (second.mail) {
    rows.push(item(t("Email"), emailNote(second), h("div", { class: "as-btns" },
      ...(second.email ? [button(t("Change…"), setEmail), button(t("Remove…"), removeEmail)] : [button(t("Add…"), setEmail)]))));
  }
  return rows;
}
