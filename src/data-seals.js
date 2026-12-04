// Settings › Data & backups › Sealed data (docs/data-safety.md §4): this computer's recovery key,
// and a backup of the Authenticator's accounts. Both are files sealed with a passphrase the user
// types into the shell's own dialog here; no widget page sees it (sealed.rs).

import { modal } from "./dialog.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";

/**
 * Asks for a passphrase: a new one (`twice`: typed again, at least `min` characters) or the one
 * a file was sealed with. Resolves to it, or null when dismissed.
 */
export function askPass(title, text, { twice = false, min = 8 } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      close?.();
      resolve(v);
    };
    const close = modal(title, (body) => {
      const field = (label) => {
        const input = h("input", { type: "password", class: "pin-input pass-input", autocomplete: "off", spellcheck: "false", maxlength: "200" });
        return [h("label", { class: "pin-field" }, label, input), input];
      };
      const [row, pass] = field(twice ? t("Passphrase") : t("Passphrase of the file"));
      const [rowAgain, again] = field(t("Again"));
      const problem = h("p", { class: "m-text pin-problem", role: "alert" });
      const ok = () => {
        if (twice && [...pass.value].length < min) return void (problem.textContent = t("Use at least {n} characters.", { n: min }));
        if (twice && pass.value !== again.value) return void (problem.textContent = t("The two are not the same."));
        if (!pass.value) return void (problem.textContent = t("Type the passphrase."));
        finish(pass.value);
      };
      body.append(h("form", { class: "pin-form", onsubmit: (e) => (e.preventDefault(), ok()) },
        h("p", { class: "m-text" }, text), row, ...(twice ? [rowAgain] : []), problem,
        h("div", { class: "d-actions" },
          h("button", { class: "btn", type: "button", onclick: () => finish(null) }, t("Cancel")),
          h("button", { class: "btn primary", type: "submit" }, t("OK")))));
      setTimeout(() => pass.focus());
    }, () => finish(null));
  });
}

const KEEP = t("Keep the passphrase somewhere safe: without it the file opens for no one, Glyx included.");

/**
 * The group: the recovery key, and the Authenticator's accounts.
 * @param {{ invoke: Function, notify(m: string): void }} env
 * @param {{ group: Function, item: Function }} ui
 */
export function dataSeals(env, ui) {
  const said = (e) => env.notify(e?.message || String(e));
  const button = (label, run) => {
    const b = h("button", { class: "btn small" }, label);
    b.onclick = async () => {
      b.disabled = true;
      try {
        await run();
      } catch (e) {
        said(e);
      }
      b.disabled = false;
    };
    return b;
  };
  const saveKey = button(t("Save…"), async () => {
    const pass = await askPass(t("Recovery key"), `${t("Choose a passphrase to seal this computer's recovery key with.")} ${KEEP}`, { twice: true });
    if (!pass) return;
    const path = await env.invoke("seal_recovery_save", { pass });
    if (path) env.notify(t("Recovery key saved to {path}. Keep it off this computer.", { path }));
  });
  const useKey = button(t("Use one…"), async () => {
    const pass = await askPass(t("Recovery key"), t("Type the passphrase the recovery key was sealed with, then pick its file."));
    if (!pass) return;
    if (await env.invoke("seal_recovery_use", { pass })) env.notify(t("This computer now opens what the other one sealed. It shows within a few seconds."));
  });
  const backUp = button(t("Back up…"), async () => {
    const pass = await askPass(t("Authenticator accounts"), `${t("Choose a passphrase to seal the backup of your accounts with.")} ${KEEP}`, { twice: true });
    if (!pass) return;
    const r = await env.invoke("otp_export", { pass });
    if (r) {
      const v = { n: r.count, path: r.path };
      env.notify(r.count === 1 ? t("{n} account backed up to {path}.", v) : t("{n} accounts backed up to {path}.", v));
    }
  });
  const bringBack = button(t("Restore…"), async () => {
    const pass = await askPass(t("Authenticator accounts"), t("Type the passphrase the backup was sealed with, then pick its file."));
    if (!pass) return;
    const r = await env.invoke("otp_import", { pass });
    if (!r) return;
    const n = r.duplicates;
    const dup = !n ? "" : ` ${n === 1 ? t("{n} already here was left as it is.", { n }) : t("{n} already here were left as they are.", { n })}`;
    env.notify(`${r.added === 1 ? t("{n} account added.", { n: r.added }) : t("{n} accounts added.", { n: r.added })}${dup}`);
  });
  return ui.group(t("Sealed data"),
    t("What must not be read off a disk, a synced folder or a backup is sealed. These two files, sealed with a passphrase of yours, are how it moves."),
    ui.item(t("Recovery key"),
      t("Data a widget keeps sealed opens only on this computer. Its recovery key opens it on another one, or here after Windows is installed again."),
      h("div", { class: "as-btns" }, saveKey, useKey)),
    ui.item(t("Authenticator accounts"),
      t("They are kept only in this computer's Credential Manager, in no backup and no sync. A backup of them is the way to another computer."),
      h("div", { class: "as-btns" }, backUp, bringBack)));
}
